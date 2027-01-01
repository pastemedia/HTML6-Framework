import type { GraphicIR } from "@omega/html6-ir";

export interface ActiveGraphicRenderItem {
  graphic: GraphicIR;
  progress: number;
  elapsedSeconds: number;
  durationSeconds: number;
  bpm?: number;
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

function easeOutExpo(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

function easeInOutExpo(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t < 0.5 ? Math.pow(2, 20 * t - 10) / 2 : (2 - Math.pow(2, -20 * t + 10)) / 2;
}

function easeOutBack(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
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
 * Rewrites authored `animation-delay: <D>` and `--h6-delay: <D>` CSS declarations so per-element
 * stagger delays are preserved cleanly when locked at frame timestamp `elapsedSeconds`:
 * effective paused delay becomes `calc(<D> - <t>s) !important`.
 */
export function rewriteStaggeredDelaysInCss(rawCss: string, elapsedSeconds: number): string {
  const tSec = Math.max(0, elapsedSeconds).toFixed(4);
  let out = rawCss.replace(
    /animation-delay\s*:\s*([^;!}]+?)(?:\s*!important)?(?=\s*(?:;|}|$))/gi,
    (_full, rawDelay: string) => {
      const d = rawDelay.trim();
      return `animation-delay: calc(${d} - ${tSec}s) !important`;
    }
  );
  out = out.replace(
    /(--h6-delay\s*:\s*([^;!}]+?))(?=\s*(?:;|}|$))/gi,
    (_full, decl: string, rawDelay: string) => {
      const d = rawDelay.trim();
      return `${decl}; animation-delay: calc(${d} - ${tSec}s) !important`;
    }
  );
  return out;
}

/**
 * Rewrites authored `animation-delay` / `--h6-delay` inside inline `style="..."` attributes on
 * HTML/SVG elements inside `<h6-graphic>` so per-word kinetic staggers work inline too.
 */
export function rewriteInlineAnimationDelays(html: string, elapsedSeconds: number): string {
  if (!/(?:animation-delay|--h6-delay)/i.test(html)) return html;
  return html.replace(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (_full, dbl?: string, sgl?: string) => {
    const quote = dbl !== undefined ? '"' : "'";
    const body = dbl ?? sgl ?? "";
    if (!/(?:animation-delay|--h6-delay)/i.test(body)) {
      return `style=${quote}${body}${quote}`;
    }
    return `style=${quote}${rewriteStaggeredDelaysInCss(body, elapsedSeconds)}${quote}`;
  });
}

/**
 * Rewrites CSS animation declarations so every CSS `@keyframes` animation inside `<h6-graphic>`
 * evaluates deterministically at the exact frame timestamp (`elapsedSeconds`) with zero JS
 * using Chromium's paused negative-delay specification while preserving per-element authored
 * `animation-delay` and `--h6-delay` staggers via zero-specificity `:where(...)` base locking.
 */
export function buildDeterministicKeyframeCss(
  rawCss: string,
  elapsedSeconds: number,
  fontFaceCss = ""
): string {
  const delaySec = (-Math.max(0, elapsedSeconds)).toFixed(4);
  const parts: string[] = [];
  if (fontFaceCss) parts.push(fontFaceCss);
  // Zero-specificity base frame-lock placed BEFORE author rules so rewritten per-element stagger delays win cleanly
  parts.push(
    `:where(.h6-graphic-root *, .h6-graphic-root) { animation-play-state: paused !important; animation-delay: ${delaySec}s !important; }`
  );
  if (rawCss) parts.push(rewriteStaggeredDelaysInCss(rawCss, elapsedSeconds));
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
 * Supports CSS `@keyframes` deterministically frame-locked to `elapsedSeconds` with per-element
 * stagger delay preservation, embedded base64 `@font-face` and image data URIs, full-bleed kinetic
 * stages, BPM beat vars (`--h6-bpm`, `--h6-beat`, `--h6-beat-phase`, `--h6-beat-pulse`), and
 * `{{count}}` / `{{progress}}` / `{{percent}}` / `{{time}}` / `{{beat}}` runtime tokens.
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
  } else if (graphic.preset === "kinetic-slam") {
    // After Effects-style high-impact kinetic word slam with spring overshoot, micro camera-shake,
    // velocity-driven motion blur, and optional beat/word color-block inversion
    const rawTitle = String(graphic.props.title ?? "");
    const phrases = rawTitle.includes("|")
      ? rawTitle.split("|").map((p) => p.trim()).filter(Boolean)
      : rawTitle.split(/\s+/).filter(Boolean);
    const items = phrases.length > 0 ? phrases : ["IMPACT"];
    const effectiveBpm = item.bpm ?? graphic.bpm;
    const defaultStep =
      effectiveBpm && effectiveBpm > 0
        ? 60 / effectiveBpm
        : Math.max(0.18, durationSeconds / Math.max(1, items.length));
    const stepSec =
      graphic.props.stagger !== undefined ? Math.max(0.06, Number(graphic.props.stagger)) : defaultStep;
    const activeIdx = Math.min(items.length - 1, Math.max(0, Math.floor(elapsedSeconds / stepSec)));
    const localTime = Math.max(0, elapsedSeconds - activeIdx * stepSec);
    const slamDur = Math.min(0.24, stepSec * 0.55);
    const u = Math.min(1, localTime / Math.max(0.05, slamDur));
    const spring = easeOutBack(u);
    const slamScale = 2.25 + (1.0 - 2.25) * spring;
    const velocity = u < 1 ? Math.pow(1 - u, 2) : 0;
    const motionBlur = Number(graphic.props.motionBlur ?? 0.45);
    const blurPx = (velocity * motionBlur * 14 * s).toFixed(2);
    // Damped impact camera shake right after slam hits
    const shakeDecay = Math.exp(-localTime * 18);
    const shakeX = (Math.sin(localTime * 95 + activeIdx * 3.1) * 10 * s * shakeDecay).toFixed(2);
    const shakeY = (Math.cos(localTime * 82 + activeIdx * 2.3) * 8 * s * shakeDecay).toFixed(2);

    const invert = Boolean(graphic.props.invertOnBeat) && activeIdx % 2 === 1;
    const baseBg = String(graphic.props.bg ?? (graphic.props.invertOnBeat ? "#09090b" : "transparent"));
    const baseFg = String(graphic.props.color ?? "#ffffff");
    const bgCol = invert ? (baseFg === "#ffffff" ? "#f8fafc" : baseFg) : baseBg;
    const fgCol = invert ? (baseBg === "transparent" ? "#09090b" : baseBg) : baseFg;
    const minDim = Math.min(width, height);
    const word = items[activeIdx]!;
    const fontSize = Math.round(minDim * (word.length <= 5 ? 0.22 : word.length <= 10 ? 0.155 : 0.11));
    const masterOp = Math.max(0, Math.min(1, Number(graphic.props.opacity ?? 1)));

    bodyMarkup = `
      <div style="
        width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;
        background:${bgCol};color:${fgCol};font-family:${familyStack};opacity:${masterOp.toFixed(3)};
        overflow:hidden;padding:6%;box-sizing:border-box;
      ">
        <div style="
          transform:translate(${shakeX}px,${shakeY}px) scale(${slamScale.toFixed(4)});
          filter:${Number(blurPx) > 0.1 ? `blur(${blurPx}px)` : "none"};
          text-align:center;font-size:${fontSize}px;font-weight:900;line-height:0.96;
          letter-spacing:-0.04em;text-transform:uppercase;
          color:${activeIdx === items.length - 1 && !invert ? accent : fgCol};
        ">${escapeXmlText(word)}</div>
        ${subtitle ? `<div style="margin-top:${px(20)};font-size:${Math.round(minDim * 0.036)}px;font-weight:800;letter-spacing:0.2em;text-transform:uppercase;color:${invert ? fgCol : accent};opacity:${Math.min(1, u * 1.4).toFixed(3)};">${subtitle}</div>` : ""}
      </div>`;
  } else if (graphic.preset === "kinetic-roll") {
    // Razor-sharp masked slot-machine line/word reveal (After Effects matte-mask roll)
    const rawTitle = String(graphic.props.title ?? "");
    const lines = rawTitle.includes("|")
      ? rawTitle.split("|").map((p) => p.trim()).filter(Boolean)
      : rawTitle.split(/\s+/).filter(Boolean);
    const items = lines.length > 0 ? lines : ["KINETIC", "TYPOGRAPHY"];
    const staggerSec = Math.max(0.03, Number(graphic.props.stagger ?? 0.12));
    const revealDur = 0.34;
    const motionBlur = Number(graphic.props.motionBlur ?? 0.35);
    const minDim = Math.min(width, height);
    const fontSize = Math.round(minDim * (items.length <= 2 ? 0.145 : items.length <= 4 ? 0.112 : 0.088));
    const baseBg = String(graphic.props.bg ?? "transparent");
    const baseFg = String(graphic.props.color ?? "#ffffff");
    const effectiveBpm = item.bpm ?? graphic.bpm;
    const beatFlip =
      Boolean(graphic.props.invertOnBeat) &&
      effectiveBpm &&
      effectiveBpm > 0 &&
      Math.floor((elapsedSeconds * effectiveBpm) / 60) % 2 === 1;
    const bgCol = beatFlip ? "#f8fafc" : baseBg;
    const fgCol = beatFlip ? "#09090b" : baseFg;
    const masterOp = Math.max(0, Math.min(1, Number(graphic.props.opacity ?? 1)));

    const rowsHtml = items
      .map((line, idx) => {
        const localU = Math.max(0, Math.min(1, (elapsedSeconds - idx * staggerSec) / revealDur));
        const e = easeOutExpo(localU);
        const dir = idx % 2 === 0 ? 1 : -1;
        const yPct = ((1 - e) * 115 * dir).toFixed(2);
        const skew = ((1 - e) * 8 * dir).toFixed(2);
        const vel = localU > 0 && localU < 1 ? Math.pow(1 - localU, 2) : 0;
        const blur = (vel * motionBlur * 9 * s).toFixed(2);
        const isHero = idx === items.length - 1;
        return `<div style="overflow:hidden;padding:${px(4)} ${px(12)};">
          <div style="
            transform:translateY(${yPct}%) skewY(${skew}deg);
            filter:${Number(blur) > 0.1 ? `blur(${blur}px)` : "none"};
            font-size:${fontSize}px;font-weight:900;line-height:0.98;letter-spacing:-0.035em;
            text-transform:uppercase;color:${isHero && !beatFlip ? accent : fgCol};
          ">${escapeXmlText(line)}</div>
        </div>`;
      })
      .join("");

    bodyMarkup = `
      <div style="
        width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;
        background:${bgCol};color:${fgCol};font-family:${familyStack};opacity:${masterOp.toFixed(3)};
        padding:8%;box-sizing:border-box;text-align:center;
      ">
        ${subtitle ? `<div style="margin-bottom:${px(18)};padding:${px(6)} ${px(18)};border-radius:999px;background:${accent};color:#09090b;font-size:${Math.round(minDim * 0.028)}px;font-weight:900;letter-spacing:0.16em;text-transform:uppercase;">${subtitle}</div>` : ""}
        ${rowsHtml}
      </div>`;
  } else if (graphic.preset === "kinetic-whip") {
    // Classic After Effects 90-degree camera whip-pan & zoom typographic world
    const rawTitle = String(graphic.props.title ?? "");
    const beats = rawTitle.includes("|")
      ? rawTitle.split("|").map((p) => p.trim()).filter(Boolean)
      : rawTitle.split(/\s+/).filter(Boolean);
    const items = beats.length > 0 ? beats : ["FAST", "BOLD", "MOTION"];
    const effectiveBpm = item.bpm ?? graphic.bpm;
    const beatDur =
      effectiveBpm && effectiveBpm > 0
        ? 60 / effectiveBpm
        : Math.max(0.35, durationSeconds / Math.max(1, items.length));
    const exactBeat = Math.max(0, elapsedSeconds / beatDur);
    const beatIdx = Math.min(items.length - 1, Math.floor(exactBeat));
    const beatFrac = beatIdx < items.length - 1 ? exactBeat - beatIdx : 0;

    // Hold cleanly for first 72% of each beat, then execute exponential AE whip-pan in last 28%
    const whipWindow = 0.28;
    const whipU = beatFrac > 1 - whipWindow ? (beatFrac - (1 - whipWindow)) / whipWindow : 0;
    const whipEase = easeInOutExpo(whipU);
    const whipVelocity = whipU > 0 && whipU < 1 ? Math.sin(whipU * Math.PI) : 0;
    const motionBlur = Number(graphic.props.motionBlur ?? 0.55);
    const blurPx = (whipVelocity * motionBlur * 16 * s).toFixed(2);

    const minDim = Math.min(width, height);
    const stride = Math.round(minDim * 0.95);
    const layout = items.map((label, idx) => {
      const angles = [0, 90, 0, -90];
      const angle = angles[idx % angles.length]!;
      const x = (idx % 2 === 0 ? 1 : -1) * Math.floor((idx + 1) / 2) * stride * 0.55;
      const y = idx * stride * 0.62;
      return { label, x, y, angle };
    });

    const curr = layout[beatIdx]!;
    const next = layout[Math.min(layout.length - 1, beatIdx + 1)]!;
    const camX = curr.x + (next.x - curr.x) * whipEase;
    const camY = curr.y + (next.y - curr.y) * whipEase;
    const camRot = -(curr.angle + (next.angle - curr.angle) * whipEase);
    const camZoom = 1 + whipVelocity * 0.16;

    const invert = Boolean(graphic.props.invertOnBeat) && beatIdx % 2 === 1;
    const baseBg = String(graphic.props.bg ?? "#09090b");
    const baseFg = String(graphic.props.color ?? "#ffffff");
    const bgCol = invert ? "#f8fafc" : baseBg;
    const fgCol = invert ? "#09090b" : baseFg;
    const fontSize = Math.round(minDim * 0.145);
    const masterOp = Math.max(0, Math.min(1, Number(graphic.props.opacity ?? 1)));

    const stageItemsHtml = layout
      .map((node, idx) => {
        const isCurrent = idx === beatIdx || (whipU > 0.35 && idx === beatIdx + 1);
        const nodeColor = idx % 3 === 2 && !invert ? accent : fgCol;
        return `<div style="
          position:absolute;left:${Math.round(node.x)}px;top:${Math.round(node.y)}px;
          transform:translate(-50%,-50%) rotate(${node.angle}deg);
          white-space:nowrap;font-size:${fontSize}px;font-weight:900;letter-spacing:-0.04em;
          text-transform:uppercase;color:${nodeColor};opacity:${isCurrent ? "1" : "0.24"};
        ">${escapeXmlText(node.label)}</div>`;
      })
      .join("");

    bodyMarkup = `
      <div style="
        width:100%;height:100%;position:relative;overflow:hidden;
        background:${bgCol};color:${fgCol};font-family:${familyStack};opacity:${masterOp.toFixed(3)};
      ">
        <div style="
          position:absolute;left:50%;top:50%;width:0;height:0;
          transform:scale(${camZoom.toFixed(4)}) rotate(${camRot.toFixed(2)}deg) translate(${(-camX).toFixed(1)}px,${(-camY).toFixed(1)}px);
          filter:${Number(blurPx) > 0.1 ? `blur(${blurPx}px)` : "none"};
        ">${stageItemsHtml}</div>
        ${subtitle ? `<div style="position:absolute;bottom:6%;left:0;right:0;text-align:center;font-size:${Math.round(minDim * 0.028)}px;font-weight:800;letter-spacing:0.22em;text-transform:uppercase;color:${invert ? fgCol : accent};">${subtitle}</div>` : ""}
      </div>`;
  } else {
    // Custom sanitized declarative HTML/CSS/SVG with deterministic @keyframes, stagger-preserving delays & runtime interpolation
    const effectiveBpm = item.bpm ?? graphic.bpm;
    const beatIdxVal =
      effectiveBpm && effectiveBpm > 0 ? Math.floor((elapsedSeconds * effectiveBpm) / 60) : 0;
    const interpolated = rewriteInlineAnimationDelays(
      inlined.html
        .replace(/\{\{\s*count\s*\}\}/g, String(animatedCount))
        .replace(/\{\{\s*progress\s*\}\}/g, progress.toFixed(4))
        .replace(/\{\{\s*percent\s*\}\}/g, `${Math.round(progress * 100)}%`)
        .replace(/\{\{\s*time\s*\}\}/g, elapsedSeconds.toFixed(2))
        .replace(/\{\{\s*beat\s*\}\}/g, String(beatIdxVal)),
      elapsedSeconds
    );
    if (graphic.fullbleed) {
      const masterOp = Math.max(0, Math.min(1, Number(graphic.props.opacity ?? 1)));
      bodyMarkup = `
        <div style="width:100%;height:100%;position:relative;opacity:${masterOp.toFixed(3)};font-family:${familyStack};">
          ${interpolated}
        </div>`;
    } else {
      bodyMarkup = `
        <div style="transform:translateY(${slidePx}px) scale(${scale});opacity:${alpha.toFixed(3)};font-family:${familyStack};">
          ${interpolated}
        </div>`;
    }
  }

  const isFullStage =
    Boolean(graphic.fullbleed) ||
    graphic.preset === "kinetic-slam" ||
    graphic.preset === "kinetic-roll" ||
    graphic.preset === "kinetic-whip";

  const effectiveBpm = item.bpm ?? graphic.bpm;
  const beatVarsCss = (() => {
    if (!effectiveBpm || effectiveBpm <= 0) return "";
    const beatFloat = (Math.max(0, elapsedSeconds) * effectiveBpm) / 60;
    const beatIdx = Math.floor(beatFloat);
    const beatPhase = beatFloat - beatIdx;
    const beatPulse = Math.pow(1 - beatPhase, 3);
    return `--h6-bpm:${effectiveBpm};--h6-beat:${beatIdx};--h6-beat-phase:${beatPhase.toFixed(5)};--h6-beat-pulse:${beatPulse.toFixed(5)};`;
  })();

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <foreignObject x="0" y="0" width="${width}" height="${height}">
    <div xmlns="http://www.w3.org/1999/xhtml" class="h6-graphic-root" style="
      width:${width}px;height:${height}px;box-sizing:border-box;
      ${isFullStage ? "display:block;position:relative;overflow:hidden;" : `display:flex;${alignmentCss(pos)}`}
      --h6-t:${progress.toFixed(5)};
      --h6-ease:${ease.toFixed(5)};
      --h6-in:${inT.toFixed(5)};
      --h6-out:${outT.toFixed(5)};
      --h6-time:${elapsedSeconds.toFixed(4)};
      ${beatVarsCss}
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
