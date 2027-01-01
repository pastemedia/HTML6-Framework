import type { GraphicIR } from "@omega/html6-ir";

export interface ActiveGraphicRenderItem {
  graphic: GraphicIR;
  progress: number;
  elapsedSeconds: number;
  durationSeconds: number;
}

export interface GraphicRenderOptions {
  /** Map from asset URI (e.g. "asset:display-font@1") to base64 data URI ("data:font/woff2;base64,..."). */
  fontDataUris?: Record<string, string>;
  /** Map from local or `asset:` image URI to base64 data URI ("data:image/png;base64,...") for SVG foreignObject inlining. */
  imageDataUris?: Record<string, string>;
}

function easeOutCubic(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return 1 - Math.pow(1 - t, 3);
}

function escapeXmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function escapeCssString(text: string): string {
  return text.replace(/['"\\<>]/g, "");
}

function fontStack(lang: string, customFamily?: string): string {
  const customPrefix = customFamily ? `'${escapeCssString(customFamily)}', ` : "";
  const code = lang.trim().toLowerCase().split("-")[0] ?? "en";
  switch (code) {
    case "mni":
      return `${customPrefix}'Noto Sans Meetei Mayek', 'Noto Sans Bengali', 'Noto Sans', sans-serif`;
    case "bn":
      return `${customPrefix}'Noto Sans Bengali', 'Noto Sans', sans-serif`;
    case "hi":
      return `${customPrefix}'Noto Sans Devanagari', 'Noto Sans', sans-serif`;
    default:
      return `${customPrefix}'Noto Sans', 'Noto Sans Devanagari', 'Noto Sans Bengali', system-ui, -apple-system, sans-serif`;
  }
}

function alignmentCss(position: string): string {
  switch (position) {
    case "top":
      return "align-items:flex-start;justify-content:center;padding-top:11%;";
    case "bottom":
      return "align-items:flex-end;justify-content:center;padding-bottom:11%;";
    case "top-left":
      return "align-items:flex-start;justify-content:flex-start;padding:10% 10%;";
    case "top-right":
      return "align-items:flex-start;justify-content:flex-end;padding:10% 10%;";
    case "bottom-left":
      return "align-items:flex-end;justify-content:flex-start;padding:10% 10%;";
    case "bottom-right":
      return "align-items:flex-end;justify-content:flex-end;padding:10% 10%;";
    default:
      return "align-items:center;justify-content:center;";
  }
}

/**
 * Extracts inline `<style>...</style>` blocks from custom `<h6-graphic>` HTML so they can be
 * hoisted cleanly into the XHTML `<foreignObject>` `<style>` block and frame-locked deterministically.
 */
function extractInlineStyles(html: string): { css: string; markup: string } {
  const blocks: string[] = [];
  const markup = html.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_full, body: string) => {
    const trimmed = body.trim();
    if (trimmed) blocks.push(trimmed);
    return "";
  });
  return { css: blocks.join("\n"), markup: markup.trim() };
}

/**
 * Rewrites local and `asset:` image URIs inside `<h6-graphic>` HTML (`<img src>`, `<image href>`)
 * and CSS (`url(...)`) to resolved base64 `data:image/...` URIs so Chromium renders them inside
 * sandboxed `data:image/svg+xml` `<foreignObject>` documents without network or file-origin blocks.
 */
export function inlineGraphicImageUris(
  html: string,
  css: string,
  imageDataUris?: Record<string, string>
): { html: string; css: string } {
  if (!imageDataUris || Object.keys(imageDataUris).length === 0) {
    return { html, css };
  }
  const replaceCssUrls = (input: string): string =>
    input.replace(/url\(\s*(?:"([^"]+)"|'([^']+)'|([^)'"\s]+))\s*\)/gi, (full, d?: string, s?: string, b?: string) => {
      const uri = (d ?? s ?? b ?? "").trim();
      const resolved = imageDataUris[uri];
      return resolved ? `url("${resolved}")` : full;
    });

  const nextHtml = replaceCssUrls(
    html.replace(
      /(<(?:img|image)\b[^>]*?\b(?:src|href|xlink:href)\s*=\s*)(?:"([^"]+)"|'([^']+)')/gi,
      (full, prefix: string, d?: string, s?: string) => {
        const uri = (d ?? s ?? "").trim();
        const resolved = imageDataUris[uri];
        return resolved ? `${prefix}"${resolved}"` : full;
      }
    )
  );
  const nextCss = replaceCssUrls(css);
  return { html: nextHtml, css: nextCss };
}

/**
 * Rewrites CSS animation declarations so every CSS `@keyframes` animation inside `<h6-graphic>`
 * evaluates deterministically at the exact frame timestamp (`elapsedSeconds`) with zero JS
 * using Chromium's paused negative-delay specification (`animation-play-state: paused !important;
 * animation-delay: -<t>s !important;`).
 */
export function buildDeterministicKeyframeCss(
  rawCss: string,
  elapsedSeconds: number,
  fontFaceCss = ""
): string {
  const delaySec = (-Math.max(0, elapsedSeconds)).toFixed(4);
  const parts: string[] = [];
  if (fontFaceCss) parts.push(fontFaceCss);
  if (rawCss) parts.push(rawCss);
  // Enforce deterministic frame-accurate pause & negative delay on any animated element
  parts.push(
    `.h6-graphic-root *, .h6-graphic-root { animation-play-state: paused !important; animation-delay: ${delaySec}s !important; }`
  );
  return parts.join("\n");
}

function buildEmbeddedFontFaceCss(graphic: GraphicIR, fontDataUris?: Record<string, string>): string {
  if (!graphic.fontFamily || !graphic.fontSrc) return "";
  const dataUri = graphic.fontSrc.startsWith("data:")
    ? graphic.fontSrc
    : fontDataUris?.[graphic.fontSrc];
  if (!dataUri) return "";
  const fam = escapeCssString(graphic.fontFamily);
  return `@font-face { font-family: '${fam}'; src: url('${dataUri}'); font-display: block; }`;
}

/**
 * Builds a deterministic, sandboxed SVG + XHTML `<foreignObject>` document for an `<h6-graphic>`
 * motion-graphics layer (HyperFrames-inspired HTML/CSS/SVG motion graphics with zero untrusted JS).
 * Supports CSS `@keyframes` deterministically frame-locked to `elapsedSeconds`, embedded base64
 * `@font-face` and image data URIs, CSS custom properties (`--h6-t`, `--h6-ease`, `--h6-in`,
 * `--h6-out`, `--h6-time`), and `{{count}}` / `{{progress}}` / `{{percent}}` runtime interpolation tokens.
 */
export function buildGraphicSvgDataUrl(
  item: ActiveGraphicRenderItem,
  width: number,
  height: number,
  options: GraphicRenderOptions = {}
): string {
  const { graphic, progress, elapsedSeconds, durationSeconds } = item;
  const inT = easeOutCubic(elapsedSeconds / Math.min(0.45, Math.max(0.15, durationSeconds * 0.3)));
  const outT =
    elapsedSeconds > durationSeconds - 0.35
      ? 1 - easeOutCubic((elapsedSeconds - (durationSeconds - 0.35)) / 0.35)
      : 1;
  const alpha = Math.max(0, Math.min(1, inT * outT * Number(graphic.props.opacity ?? 1)));
  const ease = easeOutCubic(progress);

  const accent = String(graphic.props.accent ?? "#ffd166");
  const title = escapeXmlText(String(graphic.props.title ?? ""));
  const subtitle = escapeXmlText(String(graphic.props.subtitle ?? ""));
  const lang = String(graphic.props.lang ?? "en");
  const pos = String(graphic.props.position ?? "center");
  const fromVal = Number(graphic.props.from ?? 0);
  const toVal = Number(graphic.props.to ?? 100);
  const unit = escapeXmlText(String(graphic.props.unit ?? ""));
  const animatedCount = Math.round(fromVal + (toVal - fromVal) * ease);
  const familyStack = fontStack(lang, graphic.fontFamily);

  const s = Math.max(0.25, height / 720);
  const px = (n: number) => `${Math.max(1, Math.round(n * s))}px`;
  const slidePx = ((1 - inT) * 28 * s).toFixed(2);
  const scale = (0.94 + inT * 0.06).toFixed(4);
  const barPct = (inT * 100).toFixed(1);

  const extracted = extractInlineStyles(graphic.html);
  const inlined = inlineGraphicImageUris(
    extracted.markup,
    [graphic.css ?? "", extracted.css].filter(Boolean).join("\n"),
    options.imageDataUris
  );
  const combinedRawCss = inlined.css;
  const fontFaceCss = buildEmbeddedFontFaceCss(graphic, options.fontDataUris);
  const hasKeyframeOrFontCss = Boolean(combinedRawCss || fontFaceCss);
  const finalStyleBlock = hasKeyframeOrFontCss
    ? `<style>${buildDeterministicKeyframeCss(combinedRawCss, elapsedSeconds, fontFaceCss)}</style>`
    : "";

  let bodyMarkup = "";

  if (graphic.preset === "glass-card") {
    bodyMarkup = `
      <div style="
        max-width:76%;padding:${px(26)} ${px(42)};border-radius:${px(18)};
        background:linear-gradient(135deg,rgba(15,23,42,0.72),rgba(15,23,42,0.48));
        border:${Math.max(1, 1.5 * s).toFixed(1)}px solid ${accent}88;
        box-shadow:0 ${px(16)} ${px(38)} rgba(0,0,0,0.45), inset 0 1px 0 rgba(255,255,255,0.22);
        transform:translateY(${slidePx}px) scale(${scale});opacity:${alpha.toFixed(3)};
        text-align:center;color:#ffffff;font-family:${familyStack};
      ">
        <div style="height:${px(3)};width:${barPct}%;margin:0 auto ${px(14)};background:linear-gradient(90deg,transparent,${accent},transparent);border-radius:2px;"></div>
        ${title ? `<div style="font-size:${Math.round(height * 0.064)}px;font-weight:800;letter-spacing:0.03em;text-shadow:0 0 ${px(22)} ${accent}99;">${title}</div>` : ""}
        ${subtitle ? `<div style="margin-top:${px(10)};font-size:${Math.round(height * 0.03)}px;font-weight:600;color:${accent};letter-spacing:0.06em;">${subtitle}</div>` : ""}
      </div>`;
  } else if (graphic.preset === "lower-third") {
    bodyMarkup = `
      <div style="
        display:flex;align-items:center;gap:${px(16)};padding:${px(14)} ${px(28)};border-radius:${px(12)};
        background:linear-gradient(90deg,rgba(9,13,24,0.86),rgba(9,13,24,0.58));
        border-left:${px(5)} solid ${accent};
        box-shadow:0 ${px(10)} ${px(24)} rgba(0,0,0,0.45);
        transform:translateX(${(-Number(slidePx) * 1.4).toFixed(2)}px);opacity:${alpha.toFixed(3)};
        font-family:${familyStack};color:#ffffff;
      ">
        <div>
          ${title ? `<div style="font-size:${Math.round(height * 0.038)}px;font-weight:800;letter-spacing:0.02em;">${title}</div>` : ""}
          ${subtitle ? `<div style="margin-top:${px(4)};font-size:${Math.round(height * 0.023)}px;font-weight:500;color:${accent};">${subtitle}</div>` : ""}
        </div>
      </div>`;
  } else if (graphic.preset === "badge") {
    bodyMarkup = `
      <div style="
        display:inline-flex;align-items:center;gap:${px(10)};padding:${px(10)} ${px(22)};border-radius:999px;
        background:rgba(12,18,32,0.78);border:${Math.max(1, 1.5 * s).toFixed(1)}px solid ${accent};
        box-shadow:0 ${px(6)} ${px(20)} rgba(0,0,0,0.4), 0 0 ${px(14)} ${accent}55;
        transform:scale(${scale});opacity:${alpha.toFixed(3)};
        font-family:${familyStack};color:#ffffff;font-size:${Math.round(height * 0.026)}px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;
      ">
        <span style="width:${px(10)};height:${px(10)};border-radius:50%;background:${accent};box-shadow:0 0 ${px(10)} ${accent};display:inline-block;"></span>
        <span>${title || subtitle}</span>
      </div>`;
  } else if (graphic.preset === "stat-counter") {
    bodyMarkup = `
      <div style="
        padding:${px(22)} ${px(38)};border-radius:${px(16)};
        background:linear-gradient(135deg,rgba(15,23,42,0.82),rgba(15,23,42,0.58));
        border:${Math.max(1, 1.5 * s).toFixed(1)}px solid ${accent}88;text-align:center;
        transform:translateY(${slidePx}px) scale(${scale});opacity:${alpha.toFixed(3)};
        font-family:${familyStack};color:#ffffff;
      ">
        <div style="font-size:${Math.round(height * 0.11)}px;font-weight:900;color:${accent};font-variant-numeric:tabular-nums;text-shadow:0 0 ${px(24)} ${accent}88;">${animatedCount}${unit}</div>
        ${title ? `<div style="margin-top:${px(4)};font-size:${Math.round(height * 0.028)}px;font-weight:700;letter-spacing:0.1em;text-transform:uppercase;">${title}</div>` : ""}
        ${subtitle ? `<div style="margin-top:${px(4)};font-size:${Math.round(height * 0.021)}px;color:#cbd5e1;">${subtitle}</div>` : ""}
      </div>`;
  } else if (graphic.preset === "countdown-hud") {
    const hudSize = Math.max(80, Math.round(260 * s));
    const ringCircum = 2 * Math.PI * 108;
    const dashOffset = (ringCircum * (1 - ease)).toFixed(2);
    bodyMarkup = `
      <div style="position:relative;width:${hudSize}px;height:${hudSize}px;display:flex;align-items:center;justify-content:center;transform:scale(${scale});opacity:${alpha.toFixed(3)};font-family:${familyStack};">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 260" width="${hudSize}" height="${hudSize}" style="position:absolute;inset:0;">
          <circle cx="130" cy="130" r="108" fill="rgba(8,12,24,0.48)" stroke="${accent}44" stroke-width="6"/>
          <circle cx="130" cy="130" r="108" fill="none" stroke="${accent}" stroke-width="6" stroke-linecap="round"
            stroke-dasharray="${ringCircum.toFixed(2)}" stroke-dashoffset="${dashOffset}" transform="rotate(-90 130 130)"/>
        </svg>
        <div style="position:relative;text-align:center;color:#ffffff;">
          <div style="font-size:${Math.round(88 * s)}px;font-weight:900;line-height:1;text-shadow:0 0 ${px(24)} ${accent};">${title || String(animatedCount)}</div>
          ${subtitle ? `<div style="margin-top:${px(8)};font-size:${Math.round(18 * s)}px;font-weight:700;letter-spacing:0.18em;color:${accent};">${subtitle}</div>` : ""}
        </div>
      </div>`;
  } else if (graphic.preset === "split-text") {
    // Landing.love-inspired staggered kinetic split-text (masked slide-up + blur-to-sharp reveal)
    const splitMode = String(graphic.props.split ?? "word").toLowerCase();
    const staggerSec = Math.max(0.01, Math.min(0.4, Number(graphic.props.stagger ?? (splitMode === "char" ? 0.035 : 0.08))));
    const rawTitle = String(graphic.props.title ?? "");
    const tokens = splitMode === "char" ? Array.from(rawTitle) : rawTitle.split(/\s+/).filter(Boolean);
    const revealDur = 0.42;
    const tokenHtml = tokens
      .map((tok, idx) => {
        const localT = (elapsedSeconds - idx * staggerSec) / revealDur;
        const e = easeOutCubic(localT);
        const yPct = ((1 - e) * 118).toFixed(2);
        const blurPx = ((1 - e) * 6 * s).toFixed(2);
        const tokScale = (0.92 + e * 0.08).toFixed(4);
        const safeTok = tok === " " ? "&#160;" : escapeXmlText(tok);
        const gap = splitMode === "char" ? "0" : `0 ${px(8)}`;
        return `<span style="display:inline-block;overflow:hidden;vertical-align:bottom;margin:${gap};"><span style="display:inline-block;transform:translateY(${yPct}%) scale(${tokScale});opacity:${e.toFixed(3)};filter:blur(${blurPx}px);">${safeTok}</span></span>`;
      })
      .join("");
    const subDelay = Math.min(durationSeconds * 0.45, tokens.length * staggerSec * 0.65 + 0.12);
    const subEase = easeOutCubic((elapsedSeconds - subDelay) / 0.45);
    const barW = (easeOutCubic(elapsedSeconds / 0.65) * 100).toFixed(1);
    bodyMarkup = `
      <div style="
        max-width:82%;text-align:center;color:#ffffff;font-family:${familyStack};
        opacity:${outT.toFixed(3)};
      ">
        <div style="font-size:${Math.round(height * 0.082)}px;font-weight:900;line-height:1.08;letter-spacing:-0.02em;text-shadow:0 ${px(6)} ${px(28)} rgba(0,0,0,0.65);">${tokenHtml}</div>
        <div style="height:${px(3)};width:${barW}%;max-width:${px(260)};margin:${px(14)} auto 0;background:linear-gradient(90deg,transparent,${accent},transparent);border-radius:999px;"></div>
        ${subtitle ? `<div style="margin-top:${px(12)};font-size:${Math.round(height * 0.028)}px;font-weight:600;letter-spacing:0.14em;text-transform:uppercase;color:${accent};opacity:${subEase.toFixed(3)};transform:translateY(${((1 - subEase) * 14 * s).toFixed(2)}px);">${subtitle}</div>` : ""}
      </div>`;
  } else {
    // Custom sanitized declarative HTML/CSS/SVG with deterministic @keyframes & runtime interpolation
    const interpolated = inlined.html
      .replace(/\{\{\s*count\s*\}\}/g, String(animatedCount))
      .replace(/\{\{\s*progress\s*\}\}/g, progress.toFixed(4))
      .replace(/\{\{\s*percent\s*\}\}/g, `${Math.round(progress * 100)}%`)
      .replace(/\{\{\s*time\s*\}\}/g, elapsedSeconds.toFixed(2));
    bodyMarkup = `
      <div style="transform:translateY(${slidePx}px) scale(${scale});opacity:${alpha.toFixed(3)};font-family:${familyStack};">
        ${interpolated}
      </div>`;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <foreignObject x="0" y="0" width="${width}" height="${height}">
    <div xmlns="http://www.w3.org/1999/xhtml" class="h6-graphic-root" style="
      width:${width}px;height:${height}px;box-sizing:border-box;
      display:flex;${alignmentCss(pos)}
      --h6-t:${progress.toFixed(5)};
      --h6-ease:${ease.toFixed(5)};
      --h6-in:${inT.toFixed(5)};
      --h6-out:${outT.toFixed(5)};
      --h6-time:${elapsedSeconds.toFixed(4)};
    ">${finalStyleBlock}${bodyMarkup}</div>
  </foreignObject>
</svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

/**
 * Deterministically rasterizes sandboxed HTML/CSS/SVG `<h6-graphic>` layers onto the
 * composite Canvas2D frame without executing any JavaScript or tainting canvas readback.
 */
export async function drawGraphicsToCanvas2D(
  ctx: CanvasRenderingContext2D,
  graphics: readonly ActiveGraphicRenderItem[],
  width: number,
  height: number,
  options: GraphicRenderOptions = {}
): Promise<void> {
  if (graphics.length === 0 || typeof Image === "undefined") return;
  for (const item of graphics) {
    const dataUrl = buildGraphicSvgDataUrl(item, width, height, options);
    await new Promise<void>((resolve) => {
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, 0, 0, width, height);
        resolve();
      };
      img.onerror = () => resolve();
      img.src = dataUrl;
    });
  }
}
