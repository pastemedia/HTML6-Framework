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
 * Declarative SVG Trim-Paths helper (`data-h6-draw`) for 2D explainer videos.
 * Rewrites matching `<path>`, `<line>`, `<polyline>`, `<polygon>`, `<circle>`, `<rect>`, and
 * `<ellipse>` elements to inject `pathLength="1"`, `stroke-dasharray="1"`, and a deterministic
 * frame-locked `stroke-dashoffset` driven by `elapsedSeconds` and optional
 * `data-h6-draw-delay` (seconds, default `0`) and `data-h6-draw-duration` (seconds, default `0.65`).
 */
export function applySvgTrimPaths(
  html: string,
  elapsedSeconds: number,
  durationSeconds = 1
): string {
  if (!/\bdata-h6-draw\b/i.test(html)) return html;
  return html.replace(
    /<(path|line|polyline|polygon|circle|rect|ellipse)\b([^>]*?)(\s*\/?)>/gi,
    (full, tag: string, attrs: string, selfClose: string) => {
      if (!/\bdata-h6-draw(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/i.test(attrs)) {
        return full;
      }
      const delayMatch = /\bdata-h6-draw-delay\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
      const durMatch = /\bdata-h6-draw-duration\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
      const delay = delayMatch ? Number(delayMatch[1] ?? delayMatch[2] ?? delayMatch[3]) : 0;
      const defaultDur = Math.max(0.15, Math.min(0.65, durationSeconds * 0.6));
      const dur = durMatch ? Number(durMatch[1] ?? durMatch[2] ?? durMatch[3]) : defaultDur;
      const safeDelay = Number.isFinite(delay) && delay >= 0 ? delay : 0;
      const safeDur = Number.isFinite(dur) && dur > 0 ? dur : defaultDur;
      const localT = (elapsedSeconds - safeDelay) / safeDur;
      const eased = easeOutCubic(localT);
      const dashOffset = (1 - eased).toFixed(4);

      let cleaned = attrs
        .replace(/\bpathLength\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        .replace(/\bstroke-dasharray\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        .replace(/\bstroke-dashoffset\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "")
        .trim();
      const extra = `pathLength="1" stroke-dasharray="1" stroke-dashoffset="${dashOffset}"`;
      return `<${tag}${cleaned ? ` ${cleaned}` : ""} ${extra}${selfClose}>`;
    }
  );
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
  } else if (graphic.preset === "browser-mockup") {
    // Clean flat-vector browser/app window mockup with animated cursor clicking CTA
    const winW = Math.round(Math.min(width * 0.82, height * 1.18));
    const winH = Math.round(winW * 0.62);
    const barH = Math.max(28, Math.round(winH * 0.1));
    const dotR = Math.max(5, Math.round(barH * 0.18));
    const bgCol = String(graphic.props.bg ?? "#f8fafc");
    const fgCol = String(graphic.props.color ?? "#0f172a");
    const masterOp = Math.max(0, Math.min(1, Number(graphic.props.opacity ?? 1)));
    const entryE = easeOutBack(Math.min(1, elapsedSeconds / 0.42));
    const winScale = (0.86 + entryE * 0.14).toFixed(4);
    const cursorT = easeInOutExpo(Math.max(0, Math.min(1, (elapsedSeconds - 0.35) / Math.max(0.4, Math.min(0.9, durationSeconds * 0.45)))));
    const clickStart = Math.max(0.75, Math.min(1.25, durationSeconds * 0.62));
    const clickPulse = elapsedSeconds >= clickStart ? Math.exp(-(elapsedSeconds - clickStart) * 9) : 0;
    const btnScale = (1 - clickPulse * 0.08).toFixed(4);
    const rippleScale = (0.2 + (elapsedSeconds >= clickStart ? Math.min(1, (elapsedSeconds - clickStart) / 0.45) * 1.4 : 0)).toFixed(3);
    const rippleOp = elapsedSeconds >= clickStart ? Math.max(0, 1 - (elapsedSeconds - clickStart) / 0.45).toFixed(3) : "0";
    const curX = (78 - cursorT * 28).toFixed(2);
    const curY = (82 - cursorT * 14).toFixed(2);
    const urlText = subtitle || "app.yourbrand.com";
    const ctaText = title || "GET STARTED";

    bodyMarkup = `
      <div style="
        width:100%;height:100%;display:flex;align-items:center;justify-content:center;
        background:${bgCol === "transparent" ? "transparent" : "transparent"};
        opacity:${masterOp.toFixed(3)};font-family:${familyStack};
      ">
        <div style="
          position:relative;width:${winW}px;height:${winH}px;border-radius:${px(18)};overflow:hidden;
          background:${bgCol};color:${fgCol};
          border:${Math.max(2, Math.round(2 * s))}px solid rgba(15,23,42,0.14);
          box-shadow:0 ${px(24)} ${px(56)} rgba(15,23,42,0.22);
          transform:scale(${winScale});
        ">
          <div style="
            height:${barH}px;background:#e2e8f0;display:flex;align-items:center;gap:${px(8)};padding:0 ${px(16)};box-sizing:border-box;
          ">
            <span style="width:${dotR * 2}px;height:${dotR * 2}px;border-radius:50%;background:#ef4444;display:inline-block;"></span>
            <span style="width:${dotR * 2}px;height:${dotR * 2}px;border-radius:50%;background:#f59e0b;display:inline-block;"></span>
            <span style="width:${dotR * 2}px;height:${dotR * 2}px;border-radius:50%;background:#22c55e;display:inline-block;"></span>
            <div style="
              margin-left:${px(12)};flex:1;height:${Math.round(barH * 0.56)}px;border-radius:999px;
              background:#ffffff;display:flex;align-items:center;padding:0 ${px(14)};
              font-size:${Math.max(10, Math.round(barH * 0.34))}px;color:#475569;font-weight:600;
            ">${urlText}</div>
          </div>
          <div style="padding:${px(30)} ${px(38)};display:flex;flex-direction:column;justify-content:center;align-items:flex-start;height:${winH - barH}px;box-sizing:border-box;gap:${px(14)};">
            <div style="width:42%;height:${px(12)};border-radius:999px;background:${accent}33;"></div>
            <div style="font-size:${Math.round(winH * 0.088)}px;font-weight:900;line-height:1.05;letter-spacing:-0.03em;color:${fgCol};">${ctaText}</div>
            <div style="width:74%;height:${px(10)};border-radius:999px;background:rgba(15,23,42,0.12);"></div>
            <div style="width:58%;height:${px(10)};border-radius:999px;background:rgba(15,23,42,0.09);"></div>
            <div style="position:relative;margin-top:${px(12)};transform:scale(${btnScale});transform-origin:left center;">
              <div style="
                display:inline-flex;align-items:center;padding:${px(12)} ${px(28)};border-radius:${px(12)};
                background:${accent};color:#0f172a;font-size:${Math.max(12, Math.round(winH * 0.044))}px;font-weight:800;letter-spacing:0.04em;
                box-shadow:0 ${px(8)} ${px(22)} ${accent}55;
              ">START MATCH →</div>
              <div style="
                position:absolute;inset:-${px(10)};border-radius:${px(18)};border:${Math.max(2, Math.round(2.5 * s))}px solid ${accent};
                transform:scale(${rippleScale});opacity:${rippleOp};pointer-events:none;
              "></div>
            </div>
          </div>
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 36 36" width="${Math.max(24, Math.round(winH * 0.11))}" height="${Math.max(24, Math.round(winH * 0.11))}" style="
            position:absolute;left:${curX}%;top:${curY}%;filter:drop-shadow(0 ${px(4)} ${px(8)} rgba(0,0,0,0.28));
          ">
            <path d="M5 3 L30 16 L18 19 L14 31 Z" fill="#0f172a" stroke="#ffffff" stroke-width="2.2" stroke-linejoin="round"/>
          </svg>
        </div>
      </div>`;
  } else if (graphic.preset === "comparison-cards") {
    // 2–4 flat-vector pricing / option comparison cards (e.g. "$50 | $500 | $5,000")
    const rawTitle = String(graphic.props.title ?? "");
    const rawSub = String(graphic.props.subtitle ?? "");
    const values = rawTitle.includes("|")
      ? rawTitle.split("|").map((p) => p.trim()).filter(Boolean)
      : rawTitle.split(/\s+/).filter(Boolean);
    const items = values.length > 0 ? values : ["$50", "$500", "$5,000"];
    const labels = rawSub ? rawSub.split("|").map((p) => p.trim()) : [];
    const staggerSec = Math.max(0.05, Number(graphic.props.stagger ?? 0.14));
    const highlightIdx =
      graphic.props.highlight !== undefined
        ? Math.min(items.length - 1, Math.max(0, Number(graphic.props.highlight)))
        : Math.floor(items.length / 2);
    const bgCol = String(graphic.props.bg ?? "transparent");
    const fgCol = String(graphic.props.color ?? "#0f172a");
    const masterOp = Math.max(0, Math.min(1, Number(graphic.props.opacity ?? 1)));

    const cardsHtml = items
      .map((val, idx) => {
        const localT = Math.max(0, Math.min(1, (elapsedSeconds - idx * staggerSec) / 0.36));
        const spring = easeOutBack(localT);
        const yOff = ((1 - spring) * 56 * s).toFixed(2);
        const isHi = idx === highlightIdx;
        const cScale = (isHi ? 0.94 + spring * 0.12 : 0.9 + spring * 0.1).toFixed(4);
        const checkDraw = (1 - easeOutCubic((elapsedSeconds - (idx * staggerSec + 0.25)) / 0.35)).toFixed(4);
        const label = labels[idx] ?? (idx === 0 ? "STARTER" : isHi ? "BEST MATCH" : "PREMIUM");
        return `<div style="
          flex:1;min-width:0;padding:${px(26)} ${px(20)};border-radius:${px(20)};
          background:${isHi ? "#0f172a" : "#ffffff"};color:${isHi ? "#ffffff" : fgCol};
          border:${Math.max(2, Math.round((isHi ? 3.5 : 2) * s))}px solid ${isHi ? accent : "rgba(15,23,42,0.12)"};
          box-shadow:0 ${px(isHi ? 24 : 14)} ${px(isHi ? 48 : 28)} rgba(15,23,42,${isHi ? "0.28" : "0.14"});
          transform:translateY(${yOff}px) scale(${cScale});opacity:${Math.min(1, localT * 1.6).toFixed(3)};
          text-align:center;display:flex;flex-direction:column;align-items:center;gap:${px(10)};
        ">
          <div style="font-size:${Math.max(11, Math.round(height * 0.02))}px;font-weight:800;letter-spacing:0.14em;text-transform:uppercase;color:${isHi ? accent : "#64748b"};">${escapeXmlText(label)}</div>
          <div style="font-size:${Math.round(Math.min(width, height) * (items.length <= 3 ? 0.082 : 0.064))}px;font-weight:900;letter-spacing:-0.03em;line-height:1.02;">${escapeXmlText(val)}</div>
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32" width="${px(30)}" height="${px(30)}">
            <circle cx="16" cy="16" r="14" fill="${isHi ? accent : "#e2e8f0"}"/>
            <path d="M9 16.5 L14 21.5 L23 11.5" fill="none" stroke="${isHi ? "#0f172a" : "#475569"}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${checkDraw}"/>
          </svg>
        </div>`;
      })
      .join("");

    bodyMarkup = `
      <div style="
        width:100%;height:100%;display:flex;align-items:center;justify-content:center;
        background:${bgCol};font-family:${familyStack};opacity:${masterOp.toFixed(3)};
        padding:6% 8%;box-sizing:border-box;
      ">
        <div style="display:flex;align-items:stretch;justify-content:center;gap:${px(22)};width:100%;max-width:${px(980)};">
          ${cardsHtml}
        </div>
      </div>`;
  } else if (graphic.preset === "step-flow") {
    // Horizontal step-by-step explainer flow with sequential SVG Trim-Paths connector arrows
    const rawTitle = String(graphic.props.title ?? "");
    const steps = rawTitle.includes("|")
      ? rawTitle.split("|").map((p) => p.trim()).filter(Boolean)
      : rawTitle.split(/\s+/).filter(Boolean);
    const items = steps.length > 0 ? steps : ["BRIEF", "MATCH", "LAUNCH"];
    const staggerSec = Math.max(0.08, Number(graphic.props.stagger ?? 0.28));
    const highlightIdx =
      graphic.props.highlight !== undefined
        ? Math.min(items.length - 1, Math.max(0, Number(graphic.props.highlight)))
        : items.length - 1;
    const bgCol = String(graphic.props.bg ?? "transparent");
    const fgCol = String(graphic.props.color ?? "#0f172a");
    const masterOp = Math.max(0, Math.min(1, Number(graphic.props.opacity ?? 1)));
    const circleSz = Math.max(54, Math.round(Math.min(width, height) * 0.145));

    const nodesHtml = items
      .map((label, idx) => {
        const localT = Math.max(0, Math.min(1, (elapsedSeconds - idx * staggerSec) / 0.32));
        const pop = easeOutBack(localT);
        const isActive = idx === highlightIdx;
        const arrowOffset = (1 - easeOutCubic((elapsedSeconds - (idx * staggerSec + 0.18)) / 0.26)).toFixed(4);
        const arrowHtml =
          idx < items.length - 1
            ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 28" width="${Math.max(44, Math.round(width * 0.085))}" height="${px(28)}" style="flex-shrink:0;margin:0 ${px(6)};">
                <path d="M4 14 L78 14" fill="none" stroke="${accent}" stroke-width="4" stroke-linecap="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${arrowOffset}"/>
                <path d="M68 6 L80 14 L68 22" fill="none" stroke="${accent}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${arrowOffset}"/>
              </svg>`
            : "";
        return `<div style="display:flex;align-items:center;">
          <div style="display:flex;flex-direction:column;align-items:center;gap:${px(12)};transform:scale(${Math.max(0.01, pop).toFixed(4)});opacity:${Math.min(1, localT * 1.6).toFixed(3)};">
            <div style="
              width:${circleSz}px;height:${circleSz}px;border-radius:50%;
              background:${isActive ? accent : "#0f172a"};color:${isActive ? "#0f172a" : "#ffffff"};
              border:${Math.max(2, Math.round(3 * s))}px solid ${accent};
              display:flex;align-items:center;justify-content:center;
              font-size:${Math.round(circleSz * 0.38)}px;font-weight:900;
              box-shadow:0 ${px(12)} ${px(28)} rgba(15,23,42,0.22);
            ">${idx + 1}</div>
            <div style="font-size:${Math.max(12, Math.round(height * 0.028))}px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;color:${fgCol};white-space:nowrap;">${escapeXmlText(label)}</div>
          </div>
          ${arrowHtml}
        </div>`;
      })
      .join("");

    bodyMarkup = `
      <div style="
        width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:${px(22)};
        background:${bgCol};font-family:${familyStack};opacity:${masterOp.toFixed(3)};padding:6%;box-sizing:border-box;
      ">
        ${subtitle ? `<div style="font-size:${Math.max(12, Math.round(height * 0.024))}px;font-weight:800;letter-spacing:0.18em;text-transform:uppercase;color:${accent};">${subtitle}</div>` : ""}
        <div style="display:flex;align-items:center;justify-content:center;flex-wrap:nowrap;">${nodesHtml}</div>
      </div>`;
  } else if (graphic.preset === "mascot") {
    // Articulated 2D flat-vector presenter puppet (head bob, blink, talking mouth, arm wave/point pivots)
    const pose = String(graphic.props.pose ?? "wave").toLowerCase();
    const bgCol = String(graphic.props.bg ?? "transparent");
    const masterOp = Math.max(0, Math.min(1, Number(graphic.props.opacity ?? 1)));
    const bobY = (Math.sin(elapsedSeconds * 3.8) * 6).toFixed(2);
    const headTilt = (Math.sin(elapsedSeconds * 2.4) * 3.2).toFixed(2);
    const blinkCycle = elapsedSeconds % 3.2;
    const eyeScaleY = blinkCycle > 3.04 ? "0.14" : "1";
    const rightArmRot =
      pose === "wave"
        ? (-122 + Math.sin(elapsedSeconds * 9.5) * 24).toFixed(2)
        : pose === "point"
          ? (-82 + Math.sin(elapsedSeconds * 4.5) * 6).toFixed(2)
          : pose === "talk"
            ? (-38 + Math.sin(elapsedSeconds * 6.5) * 14).toFixed(2)
            : (-12 + Math.sin(elapsedSeconds * 2.6) * 4).toFixed(2);
    const leftArmRot =
      pose === "talk"
        ? (28 + Math.cos(elapsedSeconds * 5.2) * 12).toFixed(2)
        : (10 + Math.sin(elapsedSeconds * 2.6) * 4).toFixed(2);
    const mouthRy =
      pose === "talk" || pose === "wave"
        ? (4 + Math.abs(Math.sin(elapsedSeconds * 12.5)) * 7).toFixed(2)
        : "3";
    const puppetH = Math.round(Math.min(width, height) * 0.72);
    const puppetW = Math.round(puppetH * 0.78);

    bodyMarkup = `
      <div style="
        width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;
        background:${bgCol};font-family:${familyStack};opacity:${masterOp.toFixed(3)};padding-bottom:6%;box-sizing:border-box;
      ">
        ${title ? `<div style="margin-bottom:${px(12)};padding:${px(10)} ${px(22)};border-radius:${px(16)};background:#ffffff;color:#0f172a;font-size:${Math.max(14, Math.round(height * 0.032))}px;font-weight:800;box-shadow:0 ${px(10)} ${px(24)} rgba(15,23,42,0.18);">${title}</div>` : ""}
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 280 360" width="${puppetW}" height="${puppetH}">
          <g transform="translate(0,${bobY})">
            <!-- Legs -->
            <rect x="108" y="256" width="24" height="84" rx="12" fill="#1e293b"/>
            <rect x="148" y="256" width="24" height="84" rx="12" fill="#1e293b"/>
            <!-- Left Arm -->
            <g transform="rotate(${leftArmRot} 96 168)">
              <rect x="76" y="162" width="22" height="82" rx="11" fill="${accent}"/>
              <circle cx="87" cy="248" r="11" fill="#f1c27d"/>
            </g>
            <!-- Right Arm (Wave / Point / Talk Pivot) -->
            <g transform="rotate(${rightArmRot} 184 168)">
              <rect x="182" y="162" width="22" height="82" rx="11" fill="${accent}"/>
              <circle cx="193" cy="248" r="11" fill="#f1c27d"/>
            </g>
            <!-- Torso -->
            <rect x="92" y="148" width="96" height="122" rx="30" fill="${accent}"/>
            <path d="M126 148 L140 186 L154 148 Z" fill="#ffffff" opacity="0.9"/>
            <!-- Head Pivot -->
            <g transform="rotate(${headTilt} 140 112)">
              <circle cx="140" cy="96" r="46" fill="#f1c27d"/>
              <path d="M96 92 C98 52, 182 52, 184 92 C170 72, 114 70, 96 92 Z" fill="#0f172a"/>
              <ellipse cx="124" cy="98" rx="5" ry="5" fill="#0f172a" transform="translate(0,${((1 - Number(eyeScaleY)) * 98).toFixed(1)}) scale(1,${eyeScaleY})"/>
              <ellipse cx="156" cy="98" rx="5" ry="5" fill="#0f172a" transform="translate(0,${((1 - Number(eyeScaleY)) * 98).toFixed(1)}) scale(1,${eyeScaleY})"/>
              <ellipse cx="140" cy="118" rx="10" ry="${mouthRy}" fill="#7c2d12"/>
            </g>
          </g>
        </svg>
      </div>`;
  } else if (graphic.preset === "map-route") {
    // Apple Maps-inspired 3D tilted vector street map with glowing Trim-Paths route,
    // pulsing origin/destination pins, traveling navigation puck, and floating glass ETA pill
    const bgCol = String(graphic.props.bg ?? "#0b1220");
    const routeCol = accent || "#0a84ff";
    const fgCol = String(graphic.props.color ?? "#f8fafc");
    const masterOp = Math.max(0, Math.min(1, Number(graphic.props.opacity ?? 1)));
    const drawU = easeInOutExpo(Math.max(0, Math.min(1, (elapsedSeconds - 0.1) / Math.max(0.45, durationSeconds * 0.72))));
    const dashOffset = (1 - drawU).toFixed(4);
    const tiltDeg = (48 - drawU * 10).toFixed(2);
    const rotZ = (-14 + drawU * 18).toFixed(2);
    const zoom = (1.02 + drawU * 0.18).toFixed(4);
    const pulsePhase = (elapsedSeconds * 1.8) % 1;
    const pulseR = (10 + pulsePhase * 22).toFixed(1);
    const pulseOp = ((1 - pulsePhase) * 0.65).toFixed(3);
    // Interpolate puck position along the cubic-like route waypoints
    const pts: Array<[number, number]> = [
      [110, 420],
      [210, 320],
      [290, 260],
      [390, 175],
      [485, 110]
    ];
    const segF = drawU * (pts.length - 1);
    const segI = Math.min(pts.length - 2, Math.floor(segF));
    const segT = segF - segI;
    const puckX = (pts[segI]![0] + (pts[segI + 1]![0] - pts[segI]![0]) * segT).toFixed(1);
    const puckY = (pts[segI]![1] + (pts[segI + 1]![1] - pts[segI]![1]) * segT).toFixed(1);
    const etaSlide = ((1 - easeOutBack(Math.min(1, (elapsedSeconds - 0.15) / 0.45))) * 46 * s).toFixed(2);
    const etaTitle = title || "12 min";
    const etaSub = subtitle || "4.8 km · Fastest Route";

    bodyMarkup = `
      <div style="
        width:100%;height:100%;position:relative;overflow:hidden;
        background:radial-gradient(circle at 50% 42%, #152238 0%, ${bgCol} 78%);
        font-family:${familyStack};opacity:${masterOp.toFixed(3)};
        display:flex;align-items:center;justify-content:center;perspective:${px(960)};
      ">
        <div style="
          width:${Math.round(Math.max(width, height) * 1.05)}px;height:${Math.round(Math.max(width, height) * 0.85)}px;
          transform:rotateX(${tiltDeg}deg) rotateZ(${rotZ}deg) scale(${zoom});
          transform-style:preserve-3d;display:flex;align-items:center;justify-content:center;
        ">
          <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 500" width="100%" height="100%">
            <!-- Subtle Apple Maps street grid -->
            <g stroke="rgba(148,163,184,0.18)" stroke-width="2">
              <line x1="0" y1="70" x2="600" y2="70"/><line x1="0" y1="150" x2="600" y2="150"/>
              <line x1="0" y1="230" x2="600" y2="230"/><line x1="0" y1="310" x2="600" y2="310"/>
              <line x1="0" y1="390" x2="600" y2="390"/>
              <line x1="90" y1="0" x2="90" y2="500"/><line x1="190" y1="0" x2="190" y2="500"/>
              <line x1="290" y1="0" x2="290" y2="500"/><line x1="390" y1="0" x2="390" y2="500"/>
              <line x1="490" y1="0" x2="490" y2="500"/>
            </g>
            <!-- City blocks -->
            <g fill="rgba(30,41,59,0.58)">
              <rect x="106" y="84" width="68" height="52" rx="8"/>
              <rect x="206" y="84" width="68" height="52" rx="8"/>
              <rect x="306" y="164" width="68" height="52" rx="8"/>
              <rect x="106" y="244" width="68" height="52" rx="8"/>
              <rect x="406" y="244" width="68" height="52" rx="8"/>
              <rect x="206" y="324" width="68" height="52" rx="8"/>
              <rect x="306" y="324" width="68" height="52" rx="8"/>
            </g>
            <!-- Glowing base route shadow -->
            <path d="M110 420 L210 320 Q250 280 290 260 L390 175 L485 110" fill="none" stroke="${routeCol}" stroke-width="18" stroke-linecap="round" stroke-linejoin="round" opacity="0.22" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${dashOffset}"/>
            <!-- Crisp route core -->
            <path d="M110 420 L210 320 Q250 280 290 260 L390 175 L485 110" fill="none" stroke="${routeCol}" stroke-width="7" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${dashOffset}"/>
            <!-- Origin pin -->
            <circle cx="110" cy="420" r="8" fill="#ffffff" stroke="${routeCol}" stroke-width="4"/>
            <!-- Destination pulsing ring + pin -->
            <circle cx="485" cy="110" r="${pulseR}" fill="none" stroke="${routeCol}" stroke-width="3" opacity="${pulseOp}"/>
            <circle cx="485" cy="110" r="10" fill="${routeCol}" stroke="#ffffff" stroke-width="3"/>
            <!-- Traveling navigation puck -->
            <circle cx="${puckX}" cy="${puckY}" r="13" fill="#ffffff" opacity="0.28"/>
            <circle cx="${puckX}" cy="${puckY}" r="7" fill="#ffffff" stroke="${routeCol}" stroke-width="3.5"/>
          </svg>
        </div>
        <!-- Frosted-glass Apple Maps ETA Pill -->
        <div style="
          position:absolute;bottom:9%;left:50%;
          transform:translate(-50%, ${etaSlide}px);
          min-width:${px(260)};max-width:86%;padding:${px(16)} ${px(26)};border-radius:${px(22)};
          background:rgba(15,23,42,0.78);color:${fgCol};
          border:1.5px solid rgba(255,255,255,0.22);
          box-shadow:0 ${px(20)} ${px(48)} rgba(0,0,0,0.48), inset 0 1px 0 rgba(255,255,255,0.28);
          display:flex;align-items:center;justify-content:space-between;gap:${px(20)};
        ">
          <div>
            <div style="font-size:${Math.max(18, Math.round(height * 0.04))}px;font-weight:900;letter-spacing:-0.02em;color:${fgCol};">${etaTitle}</div>
            <div style="margin-top:${px(3)};font-size:${Math.max(11, Math.round(height * 0.02))}px;font-weight:600;color:rgba(226,232,240,0.82);">${etaSub}</div>
          </div>
          <div style="
            padding:${px(8)} ${px(16)};border-radius:999px;background:${routeCol};color:#ffffff;
            font-size:${Math.max(11, Math.round(height * 0.02))}px;font-weight:800;letter-spacing:0.06em;
          ">GO</div>
        </div>
      </div>`;
  } else if (graphic.preset === "glass-sheet") {
    // Apple-style floating frosted-glass UI sheet with hairline rim highlight, 3D tilt, and spring settle
    const bgCol = String(graphic.props.bg ?? "transparent");
    const fgCol = String(graphic.props.color ?? "#ffffff");
    const masterOp = Math.max(0, Math.min(1, Number(graphic.props.opacity ?? 1)));
    const spring = easeOutBack(Math.min(1, elapsedSeconds / 0.5));
    const liftY = ((1 - spring) * 64 * s).toFixed(2);
    const tiltY = (Math.sin(elapsedSeconds * 1.4) * 5).toFixed(2);
    const tiltX = (4 + Math.cos(elapsedSeconds * 1.1) * 3).toFixed(2);
    const progW = (easeInOutExpo(progress) * 100).toFixed(1);
    const sheetW = Math.round(Math.min(width * 0.82, 560 * s));

    bodyMarkup = `
      <div style="
        width:100%;height:100%;display:flex;align-items:center;justify-content:center;
        background:${bgCol};font-family:${familyStack};opacity:${masterOp.toFixed(3)};
        perspective:${px(900)};padding:6%;box-sizing:border-box;
      ">
        <div style="
          width:${sheetW}px;padding:${px(28)} ${px(32)};border-radius:${px(28)};
          background:linear-gradient(145deg, rgba(255,255,255,0.22), rgba(15,23,42,0.58));
          border:1.5px solid rgba(255,255,255,0.32);
          box-shadow:0 ${px(28)} ${px(64)} rgba(0,0,0,0.46), inset 0 1px 0 rgba(255,255,255,0.45);
          transform:translateY(${liftY}px) rotateX(${tiltX}deg) rotateY(${tiltY}deg) scale(${(0.92 + spring * 0.08).toFixed(4)});
          color:${fgCol};
        ">
          <div style="display:flex;align-items:center;gap:${px(14)};">
            <div style="
              width:${px(42)};height:${px(42)};border-radius:${px(12)};
              background:${accent};display:flex;align-items:center;justify-content:center;
              color:#09090b;font-size:${px(20)};font-weight:900;box-shadow:0 ${px(8)} ${px(20)} ${accent}66;
            ">●</div>
            <div style="min-width:0;flex:1;">
              <div style="font-size:${Math.max(14, Math.round(height * 0.032))}px;font-weight:800;letter-spacing:-0.01em;">${title || "Arriving in 4 min"}</div>
              ${subtitle ? `<div style="margin-top:${px(2)};font-size:${Math.max(11, Math.round(height * 0.021))}px;color:rgba(241,245,249,0.78);font-weight:500;">${subtitle}</div>` : ""}
            </div>
          </div>
          <div style="margin-top:${px(20)};height:${px(6)};border-radius:999px;background:rgba(255,255,255,0.18);overflow:hidden;">
            <div style="height:100%;width:${progW}%;border-radius:999px;background:${accent};"></div>
          </div>
        </div>
      </div>`;
  } else if (graphic.preset === "chat-thread") {
    // iMessage / WhatsApp / DM style chat story animation with spring bubble pop-ins,
    // animated typing indicator (•••), automatic smooth scroll, and Seen read receipt
    const rawTitle = String(graphic.props.title ?? "");
    const rawEntries = rawTitle
      .split("|")
      .map((p) => p.trim())
      .filter(Boolean);
    const fallbackEntries = [
      "them: Hey, are you ready?",
      "me: Just wrapping up!",
      "them: See you in 5"
    ];
    const parsed = (rawEntries.length > 0 ? rawEntries : fallbackEntries).map((entry, idx) => {
      const m = /^(me|you|out|them|in)\s*:\s*(.*)$/i.exec(entry);
      if (m) {
        const prefix = m[1]!.toLowerCase();
        const sender = prefix === "me" || prefix === "you" || prefix === "out" ? "me" : "them";
        return { sender, text: m[2]!.trim() || entry };
      }
      return { sender: idx % 2 === 0 ? "them" : "me", text: entry };
    });

    const contactName = subtitle || "Alex";
    const initial = escapeXmlText((contactName.trim()[0] ?? "A").toUpperCase());
    const bgCol = String(graphic.props.bg ?? "#0b1120");
    const isLightBg = /^#(?:f|e|d)/i.test(bgCol) || bgCol === "#ffffff";
    const fgCol = String(graphic.props.color ?? (isLightBg ? "#0f172a" : "#f8fafc"));
    const inBubbleBg = isLightBg ? "#e2e8f0" : "#1e293b";
    const inBubbleFg = isLightBg ? "#0f172a" : "#f8fafc";
    const masterOp = Math.max(0, Math.min(1, Number(graphic.props.opacity ?? 1)));
    const stepSec = Math.max(0.28, Number(graphic.props.stagger ?? 0.75));
    const typingLead = Math.min(0.42, stepSec * 0.55);

    const cardW = Math.round(Math.min(width * 0.88, height * 0.62, 620 * s));
    const cardH = Math.round(Math.min(height * 0.84, 960 * s));
    const headerH = Math.max(48, Math.round(cardH * 0.1));
    const footerH = Math.max(44, Math.round(cardH * 0.085));
    const viewportH = Math.max(120, cardH - headerH - footerH);

    // Count messages revealed at elapsedSeconds and check whether an incoming typing indicator is active
    let lastVisibleIdx = -1;
    let showTyping = false;
    for (let i = 0; i < parsed.length; i++) {
      const msgTime = (i + 1) * stepSec;
      if (elapsedSeconds >= msgTime) {
        lastVisibleIdx = i;
      } else if (parsed[i]!.sender === "them" && elapsedSeconds >= msgTime - typingLead) {
        showTyping = true;
      }
    }

    const estBubbleStep = Math.max(54, Math.round(viewportH * 0.165));
    const totalItemsVisible = lastVisibleIdx + 1 + (showTyping ? 1 : 0);
    const overflowPx = Math.max(0, totalItemsVisible * estBubbleStep - (viewportH - Math.round(32 * s)));
    const prevOverflow = Math.max(0, Math.max(0, totalItemsVisible - 1) * estBubbleStep - (viewportH - Math.round(32 * s)));
    const scrollTriggerIdx = lastVisibleIdx >= 0 ? lastVisibleIdx : 0;
    const scrollSince = Math.max(0, elapsedSeconds - (scrollTriggerIdx + 1) * stepSec);
    const scrollEase = easeOutCubic(Math.min(1, scrollSince / 0.28));
    const scrollY = (prevOverflow + (overflowPx - prevOverflow) * scrollEase).toFixed(1);

    const bubbleFont = Math.max(13, Math.round(cardW * 0.044));
    const bubblesHtml = parsed
      .map((msg, idx) => {
        const msgTime = (idx + 1) * stepSec;
        if (elapsedSeconds < msgTime) return "";
        const localT = Math.max(0, Math.min(1, (elapsedSeconds - msgTime) / 0.28));
        const pop = easeOutBack(localT);
        const yOff = ((1 - pop) * 20 * s).toFixed(2);
        const isMe = msg.sender === "me";
        const isLastOut = isMe && idx === lastVisibleIdx;
        const align = isMe ? "flex-end" : "flex-start";
        const radius = isMe
          ? `${px(18)} ${px(18)} ${px(5)} ${px(18)}`
          : `${px(18)} ${px(18)} ${px(18)} ${px(5)}`;
        return `<div style="display:flex;flex-direction:column;align-items:${align};transform:translateY(${yOff}px) scale(${(0.86 + pop * 0.14).toFixed(4)});transform-origin:${isMe ? "right bottom" : "left bottom"};opacity:${Math.min(1, localT * 1.8).toFixed(3)};">
          <div style="
            max-width:78%;padding:${px(11)} ${px(16)};border-radius:${radius};
            background:${isMe ? accent : inBubbleBg};color:${isMe ? "#ffffff" : inBubbleFg};
            font-size:${bubbleFont}px;font-weight:500;line-height:1.32;
            box-shadow:0 ${px(4)} ${px(12)} rgba(0,0,0,0.18);
          ">${escapeXmlText(msg.text)}</div>
          ${isLastOut ? `<div style="margin-top:${px(3)};margin-right:${px(4)};font-size:${Math.max(9, Math.round(bubbleFont * 0.62))}px;font-weight:600;color:rgba(148,163,184,0.88);letter-spacing:0.02em;">Seen ✓✓</div>` : ""}
        </div>`;
      })
      .join("");

    const typingHtml = showTyping
      ? (() => {
          const d1 = (0.35 + 0.65 * Math.abs(Math.sin(elapsedSeconds * 8.5))).toFixed(2);
          const d2 = (0.35 + 0.65 * Math.abs(Math.sin(elapsedSeconds * 8.5 + 0.9))).toFixed(2);
          const d3 = (0.35 + 0.65 * Math.abs(Math.sin(elapsedSeconds * 8.5 + 1.8))).toFixed(2);
          const dotSz = Math.max(6, Math.round(bubbleFont * 0.42));
          return `<div style="display:flex;align-items:center;align-self:flex-start;gap:${px(5)};padding:${px(12)} ${px(16)};border-radius:${px(18)} ${px(18)} ${px(18)} ${px(5)};background:${inBubbleBg};">
            <span style="width:${dotSz}px;height:${dotSz}px;border-radius:50%;background:${inBubbleFg};opacity:${d1};display:inline-block;"></span>
            <span style="width:${dotSz}px;height:${dotSz}px;border-radius:50%;background:${inBubbleFg};opacity:${d2};display:inline-block;"></span>
            <span style="width:${dotSz}px;height:${dotSz}px;border-radius:50%;background:${inBubbleFg};opacity:${d3};display:inline-block;"></span>
          </div>`;
        })()
      : "";

    bodyMarkup = `
      <div style="
        width:100%;height:100%;display:flex;align-items:center;justify-content:center;
        background:${bgCol};font-family:${familyStack};opacity:${masterOp.toFixed(3)};
        padding:4%;box-sizing:border-box;
      ">
        <div style="
          width:${cardW}px;height:${cardH}px;border-radius:${px(28)};overflow:hidden;
          background:${isLightBg ? "#ffffff" : "#0f172a"};
          border:1.5px solid ${isLightBg ? "rgba(15,23,42,0.12)" : "rgba(255,255,255,0.14)"};
          box-shadow:0 ${px(24)} ${px(64)} rgba(0,0,0,0.42);
          display:flex;flex-direction:column;
        ">
          <!-- Header bar -->
          <div style="
            height:${headerH}px;flex-shrink:0;padding:0 ${px(18)};box-sizing:border-box;
            background:${isLightBg ? "#f1f5f9" : "rgba(30,41,59,0.78)"};
            border-bottom:1px solid ${isLightBg ? "rgba(15,23,42,0.08)" : "rgba(255,255,255,0.08)"};
            display:flex;align-items:center;gap:${px(12)};
          ">
            <div style="
              width:${px(34)};height:${px(34)};border-radius:50%;background:${accent};color:#ffffff;
              display:flex;align-items:center;justify-content:center;font-weight:800;font-size:${px(15)};
            ">${initial}</div>
            <div>
              <div style="font-size:${Math.max(13, Math.round(headerH * 0.28))}px;font-weight:800;color:${fgCol};line-height:1.1;">${escapeXmlText(contactName)}</div>
              <div style="font-size:${Math.max(10, Math.round(headerH * 0.19))}px;font-weight:600;color:${showTyping ? accent : "#22c55e"};">${showTyping ? "typing..." : "online"}</div>
            </div>
          </div>
          <!-- Messages viewport -->
          <div style="flex:1;overflow:hidden;position:relative;padding:${px(16)};box-sizing:border-box;">
            <div style="display:flex;flex-direction:column;gap:${px(12)};transform:translateY(-${scrollY}px);">
              ${bubblesHtml}
              ${typingHtml}
            </div>
          </div>
          <!-- Input pill bar -->
          <div style="
            height:${footerH}px;flex-shrink:0;padding:0 ${px(16)};box-sizing:border-box;
            display:flex;align-items:center;gap:${px(10)};
            border-top:1px solid ${isLightBg ? "rgba(15,23,42,0.08)" : "rgba(255,255,255,0.08)"};
          ">
            <div style="
              flex:1;height:${Math.round(footerH * 0.58)}px;border-radius:999px;
              background:${isLightBg ? "#f1f5f9" : "rgba(255,255,255,0.08)"};
              border:1px solid ${isLightBg ? "rgba(15,23,42,0.1)" : "rgba(255,255,255,0.1)"};
              display:flex;align-items:center;padding:0 ${px(14)};
              font-size:${Math.max(10, Math.round(footerH * 0.26))}px;color:rgba(148,163,184,0.75);
            ">Message...</div>
            <div style="width:${Math.round(footerH * 0.56)}px;height:${Math.round(footerH * 0.56)}px;border-radius:50%;background:${accent};color:#ffffff;display:flex;align-items:center;justify-content:center;font-weight:900;font-size:${px(14)};">↑</div>
          </div>
        </div>
      </div>`;
  } else if (graphic.preset === "layer-stack") {
    // Isometric / 3D-tilted exploded layer stack (architecture / system breakdown)
    const rawTitle = String(graphic.props.title ?? "");
    const rawLayers = rawTitle.includes("|")
      ? rawTitle.split("|").map((p) => p.trim()).filter(Boolean)
      : rawTitle.split(/\s+/).filter(Boolean);
    const items = rawLayers.length > 0 ? rawLayers : ["UI", "API", "ENGINE", "DATA"];
    const staggerSec = Math.max(0.08, Number(graphic.props.stagger ?? 0.16));
    const highlightIdx =
      graphic.props.highlight !== undefined
        ? Math.min(items.length - 1, Math.max(0, Number(graphic.props.highlight)))
        : 0;
    const bgCol = String(graphic.props.bg ?? "#090d16");
    const fgCol = String(graphic.props.color ?? "#f8fafc");
    const masterOp = Math.max(0, Math.min(1, Number(graphic.props.opacity ?? 1)));
    const explodeT = easeInOutExpo(Math.max(0, Math.min(1, elapsedSeconds / Math.max(0.6, durationSeconds * 0.55))));
    const plateW = Math.round(Math.min(width * 0.42, height * 0.58));
    const plateH = Math.round(plateW * 0.48);
    const gapY = Math.round((24 + explodeT * 58) * s);
    const startOffsetY = -((items.length - 1) * gapY) / 2;

    const platesHtml = items
      .map((label, idx) => {
        const localT = Math.max(0, Math.min(1, (elapsedSeconds - idx * staggerSec) / 0.4));
        const pop = easeOutBack(localT);
        const isHi = idx === highlightIdx;
        const yPos = (startOffsetY + idx * gapY + (1 - pop) * 40 * s).toFixed(1);
        const zOrder = items.length - idx;
        return `<div style="
          position:absolute;left:50%;top:50%;z-index:${zOrder};
          transform:translate(-50%, calc(-50% + ${yPos}px)) scale(${(0.9 + pop * 0.1).toFixed(4)});
          opacity:${Math.min(1, localT * 1.6).toFixed(3)};
          display:flex;align-items:center;gap:${px(26)};
        ">
          <div style="
            width:${plateW}px;height:${plateH}px;border-radius:${px(18)};
            transform:rotateX(56deg) rotateZ(-30deg);
            background:${isHi ? `linear-gradient(135deg, ${accent}, #0f172a)` : "linear-gradient(135deg, rgba(51,65,85,0.92), rgba(15,23,42,0.95))"};
            border:${Math.max(2, Math.round((isHi ? 3 : 1.5) * s))}px solid ${isHi ? "#ffffff" : `${accent}88`};
            box-shadow:0 ${px(16)} ${px(32)} rgba(0,0,0,0.48);
            display:flex;align-items:center;justify-content:center;
            font-size:${Math.max(14, Math.round(plateH * 0.24))}px;font-weight:900;color:${fgCol};letter-spacing:0.08em;
          ">0${idx + 1}</div>
          <div style="display:flex;align-items:center;gap:${px(10)};white-space:nowrap;">
            <span style="width:${px(28)};height:2px;background:${isHi ? accent : "rgba(148,163,184,0.55)"};display:inline-block;"></span>
            <span style="
              padding:${px(6)} ${px(14)};border-radius:${px(10)};
              background:${isHi ? accent : "rgba(15,23,42,0.82)"};
              color:${isHi ? "#090d16" : fgCol};
              border:1px solid ${isHi ? accent : "rgba(255,255,255,0.16)"};
              font-size:${Math.max(12, Math.round(height * 0.026))}px;font-weight:800;letter-spacing:0.08em;text-transform:uppercase;
            ">${escapeXmlText(label)}</span>
          </div>
        </div>`;
      })
      .join("");

    bodyMarkup = `
      <div style="
        width:100%;height:100%;position:relative;overflow:hidden;
        background:radial-gradient(circle at 46% 50%, #162033 0%, ${bgCol} 78%);
        font-family:${familyStack};opacity:${masterOp.toFixed(3)};perspective:${px(1100)};
      ">
        ${subtitle ? `<div style="position:absolute;top:7%;left:0;right:0;text-align:center;font-size:${Math.max(12, Math.round(height * 0.026))}px;font-weight:800;letter-spacing:0.2em;text-transform:uppercase;color:${accent};">${subtitle}</div>` : ""}
        ${platesHtml}
      </div>`;
  } else if (graphic.preset === "hierarchy-tree") {
    // Org chart / system breakdown tree with Trim-Paths SVG branches
    const rawTitle = String(graphic.props.title ?? "");
    const rawChildren = rawTitle.includes("|")
      ? rawTitle.split("|").map((p) => p.trim()).filter(Boolean)
      : rawTitle.split(/\s+/).filter(Boolean);
    const children = rawChildren.length > 0 ? rawChildren : ["DESIGN", "CODE", "AUDIO", "EXPORT"];
    const rootLabel = subtitle || "CORE SYSTEM";
    const highlightIdx =
      graphic.props.highlight !== undefined
        ? Math.min(children.length - 1, Math.max(0, Number(graphic.props.highlight)))
        : -1;
    const staggerSec = Math.max(0.08, Number(graphic.props.stagger ?? 0.14));
    const bgCol = String(graphic.props.bg ?? "#090d16");
    const fgCol = String(graphic.props.color ?? "#f8fafc");
    const masterOp = Math.max(0, Math.min(1, Number(graphic.props.opacity ?? 1)));

    const rootPop = easeOutBack(Math.min(1, elapsedSeconds / 0.35));
    const trunkOffset = (1 - easeOutCubic(Math.min(1, (elapsedSeconds - 0.12) / 0.32))).toFixed(4);
    const svgW = 800;
    const svgH = 110;
    const rootX = svgW / 2;

    const branchPaths = children
      .map((_, idx) => {
        const cx = ((idx + 0.5) / children.length) * svgW;
        const bDelay = 0.22 + idx * staggerSec * 0.7;
        const off = (1 - easeOutCubic(Math.max(0, Math.min(1, (elapsedSeconds - bDelay) / 0.34)))).toFixed(4);
        return `<path d="M${rootX} 48 L${cx.toFixed(1)} 48 L${cx.toFixed(1)} 106" fill="none" stroke="${idx === highlightIdx ? accent : "rgba(148,163,184,0.65)"}" stroke-width="${idx === highlightIdx ? 5 : 3}" stroke-linecap="round" stroke-linejoin="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${off}"/>`;
      })
      .join("");

    const childNodesHtml = children
      .map((label, idx) => {
        const localT = Math.max(0, Math.min(1, (elapsedSeconds - (0.36 + idx * staggerSec)) / 0.34));
        const pop = easeOutBack(localT);
        const isHi = idx === highlightIdx;
        return `<div style="
          flex:1;min-width:0;padding:${px(18)} ${px(12)};border-radius:${px(16)};
          background:${isHi ? accent : "#1e293b"};color:${isHi ? "#090d16" : fgCol};
          border:2px solid ${isHi ? accent : `${accent}66`};
          box-shadow:0 ${px(12)} ${px(28)} rgba(0,0,0,0.34);
          transform:translateY(${((1 - pop) * 28 * s).toFixed(2)}px) scale(${Math.max(0.05, pop).toFixed(4)});
          opacity:${Math.min(1, localT * 1.6).toFixed(3)};
          text-align:center;font-size:${Math.max(12, Math.round(height * 0.025))}px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;
        ">${escapeXmlText(label)}</div>`;
      })
      .join("");

    bodyMarkup = `
      <div style="
        width:100%;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;
        background:radial-gradient(circle at 50% 35%, #162033 0%, ${bgCol} 80%);
        font-family:${familyStack};opacity:${masterOp.toFixed(3)};padding:8%;box-sizing:border-box;
      ">
        <div style="
          padding:${px(18)} ${px(34)};border-radius:${px(18)};
          background:${accent};color:#090d16;
          font-size:${Math.max(16, Math.round(height * 0.036))}px;font-weight:900;letter-spacing:0.08em;text-transform:uppercase;
          box-shadow:0 ${px(16)} ${px(40)} ${accent}55;
          transform:scale(${Math.max(0.05, rootPop).toFixed(4)});
        ">${escapeXmlText(rootLabel)}</div>
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" style="width:82%;max-width:${px(820)};height:${px(108)};overflow:visible;">
          <path d="M${rootX} 0 L${rootX} 48" fill="none" stroke="${accent}" stroke-width="4" stroke-linecap="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${trunkOffset}"/>
          ${branchPaths}
        </svg>
        <div style="display:flex;align-items:stretch;justify-content:center;gap:${px(16)};width:88%;max-width:${px(880)};">
          ${childNodesHtml}
        </div>
      </div>`;
  } else if (graphic.preset === "blueprint-callout") {
    // Blueprint grid stage with centered subject box and animated SVG leader-line annotations
    const rawTitle = String(graphic.props.title ?? "");
    const rawNotes = rawTitle.includes("|")
      ? rawTitle.split("|").map((p) => p.trim()).filter(Boolean)
      : rawTitle.split(/\s+/).filter(Boolean);
    const notes = rawNotes.length > 0 ? rawNotes : ["FRAME", "ENGINE", "AUDIO", "OUTPUT"];
    const coreTitle = subtitle || "CORE MODULE";
    const staggerSec = Math.max(0.08, Number(graphic.props.stagger ?? 0.18));
    const bgCol = String(graphic.props.bg ?? "#071527");
    const fgCol = String(graphic.props.color ?? "#e0f2fe");
    const masterOp = Math.max(0, Math.min(1, Number(graphic.props.opacity ?? 1)));
    const corePop = easeOutBack(Math.min(1, elapsedSeconds / 0.36));

    const slots: Array<{ x1: number; y1: number; x2: number; y2: number; lx: number; align: string }> = [
      { x1: 350, y1: 195, x2: 200, y2: 120, lx: 30, align: "left" },
      { x1: 550, y1: 195, x2: 700, y2: 120, lx: 715, align: "left" },
      { x1: 350, y1: 325, x2: 200, y2: 400, lx: 30, align: "left" },
      { x1: 550, y1: 325, x2: 700, y2: 400, lx: 715, align: "left" }
    ];

    const calloutsSvg = notes
      .slice(0, 4)
      .map((label, idx) => {
        const slot = slots[idx]!;
        const localT = Math.max(0, Math.min(1, (elapsedSeconds - (0.2 + idx * staggerSec)) / 0.38));
        const off = (1 - easeOutCubic(localT)).toFixed(4);
        const textOp = Math.max(0, Math.min(1, (localT - 0.35) / 0.45)).toFixed(3);
        const labelX = idx % 2 === 0 ? slot.x2 - 14 : slot.x2 + 14;
        const anchor = idx % 2 === 0 ? "end" : "start";
        return `<g>
          <path d="M${slot.x1} ${slot.y1} L${slot.x2} ${slot.y2}" fill="none" stroke="${accent}" stroke-width="3" stroke-linecap="round" pathLength="1" stroke-dasharray="1" stroke-dashoffset="${off}"/>
          <circle cx="${slot.x1}" cy="${slot.y1}" r="6" fill="${accent}" opacity="${Math.min(1, localT * 2).toFixed(3)}"/>
          <circle cx="${slot.x2}" cy="${slot.y2}" r="4.5" fill="#ffffff" opacity="${textOp}"/>
          <text x="${labelX}" y="${slot.y2 + 6}" fill="${fgCol}" font-size="22" font-weight="800" text-anchor="${anchor}" letter-spacing="2" opacity="${textOp}">${escapeXmlText(label.toUpperCase())}</text>
        </g>`;
      })
      .join("");

    bodyMarkup = `
      <div style="
        width:100%;height:100%;display:flex;align-items:center;justify-content:center;
        background:${bgCol};font-family:${familyStack};opacity:${masterOp.toFixed(3)};position:relative;overflow:hidden;
      ">
        <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 520" style="width:94%;height:92%;">
          <!-- Blueprint grid -->
          <g stroke="rgba(56,189,248,0.14)" stroke-width="1">
            <line x1="0" y1="65" x2="900" y2="65"/><line x1="0" y1="130" x2="900" y2="130"/>
            <line x1="0" y1="195" x2="900" y2="195"/><line x1="0" y1="260" x2="900" y2="260"/>
            <line x1="0" y1="325" x2="900" y2="325"/><line x1="0" y1="390" x2="900" y2="390"/>
            <line x1="0" y1="455" x2="900" y2="455"/>
            <line x1="150" y1="0" x2="150" y2="520"/><line x1="300" y1="0" x2="300" y2="520"/>
            <line x1="450" y1="0" x2="450" y2="520"/><line x1="600" y1="0" x2="600" y2="520"/>
            <line x1="750" y1="0" x2="750" y2="520"/>
          </g>
          <!-- Center framed blueprint subject -->
          <g transform="translate(450,260) scale(${Math.max(0.05, corePop).toFixed(4)}) translate(-450,-260)">
            <rect x="330" y="175" width="240" height="170" rx="18" fill="rgba(14,165,233,0.12)" stroke="${accent}" stroke-width="3.5" stroke-dasharray="10 6"/>
            <text x="450" y="268" fill="${fgCol}" font-size="24" font-weight="900" text-anchor="middle" letter-spacing="2.5">${escapeXmlText(coreTitle.toUpperCase())}</text>
          </g>
          ${calloutsSvg}
        </svg>
      </div>`;
  } else {
    // Custom sanitized declarative HTML/CSS/SVG with deterministic @keyframes, stagger-preserving delays, SVG Trim-Paths & runtime interpolation
    const effectiveBpm = item.bpm ?? graphic.bpm;
    const beatIdxVal =
      effectiveBpm && effectiveBpm > 0 ? Math.floor((elapsedSeconds * effectiveBpm) / 60) : 0;
    const interpolated = applySvgTrimPaths(
      rewriteInlineAnimationDelays(
        inlined.html
          .replace(/\{\{\s*count\s*\}\}/g, String(animatedCount))
          .replace(/\{\{\s*progress\s*\}\}/g, progress.toFixed(4))
          .replace(/\{\{\s*percent\s*\}\}/g, `${Math.round(progress * 100)}%`)
          .replace(/\{\{\s*time\s*\}\}/g, elapsedSeconds.toFixed(2))
          .replace(/\{\{\s*beat\s*\}\}/g, String(beatIdxVal)),
        elapsedSeconds
      ),
      elapsedSeconds,
      durationSeconds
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
    graphic.preset === "kinetic-whip" ||
    graphic.preset === "browser-mockup" ||
    graphic.preset === "comparison-cards" ||
    graphic.preset === "step-flow" ||
    graphic.preset === "mascot" ||
    graphic.preset === "map-route" ||
    graphic.preset === "glass-sheet" ||
    graphic.preset === "chat-thread" ||
    graphic.preset === "layer-stack" ||
    graphic.preset === "hierarchy-tree" ||
    graphic.preset === "blueprint-callout";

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
