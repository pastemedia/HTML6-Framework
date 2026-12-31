import type { ThemePack } from "@omega/html6-themes";

export interface OverlaySubtitleItem {
  text: string;
  lang: string;
  position: "bottom" | "top" | "cinema";
}

export interface OverlayDrawOptions {
  width: number;
  height: number;
  theme: ThemePack;
  subtitles: readonly OverlaySubtitleItem[];
  vignetteIntensity?: number;
  fadeBlackAlpha?: number;
  letterbox?: boolean;
}

function fontForLang(lang: string): string {
  const code = lang.trim().toLowerCase().split("-")[0] ?? "en";
  switch (code) {
    case "mni":
      return '"Noto Sans Meetei Mayek", "Noto Sans Bengali", "Noto Sans", sans-serif';
    case "bn":
      return '"Noto Sans Bengali", "Noto Sans", sans-serif';
    case "hi":
      return '"Noto Sans Devanagari", "Noto Sans", sans-serif';
    default:
      return '"Noto Sans", "Noto Sans Meetei Mayek", "Noto Sans Bengali", "Noto Sans Devanagari", system-ui, sans-serif';
  }
}

/**
 * Strips any residual HTML/control sequences before drawing subtitle text onto a 2D canvas.
 */
export function sanitizeSubtitleForCanvas(text: string): string {
  return text.replace(/<[^>]*>/g, "").replace(/[\u0000-\u001F\u007F]/g, "").trim();
}

/**
 * Draws post-tonemap 2D overlays (vignette, cinema letterbox, fade transitions,
 * and multi-script sanitized subtitles) onto a 2D canvas context.
 */
export function drawOverlaysToCanvas2D(ctx: CanvasRenderingContext2D, opts: OverlayDrawOptions): void {
  const { width, height, theme } = opts;

  // Vignette
  const vignette = opts.vignetteIntensity ?? theme.postDefaults.vignette;
  if (vignette > 0.01) {
    const cx = width / 2;
    const cy = height / 2;
    const outerR = Math.hypot(cx, cy);
    const grad = ctx.createRadialGradient(cx, cy, outerR * 0.45, cx, cy, outerR);
    grad.addColorStop(0, "rgba(0,0,0,0)");
    grad.addColorStop(1, `rgba(0,0,0,${Math.min(0.85, vignette).toFixed(3)})`);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  // Optional cinema letterbox bars
  if (opts.letterbox) {
    const barH = Math.round(height * 0.09);
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, width, barH);
    ctx.fillRect(0, height - barH, width, barH);
  }

  // Subtitles
  for (const sub of opts.subtitles) {
    const safeText = sanitizeSubtitleForCanvas(sub.text);
    if (!safeText) continue;

    const fontSize = Math.max(16, Math.round(height * 0.034));
    ctx.save();
    ctx.font = `600 ${fontSize}px ${fontForLang(sub.lang)}`;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    const metrics = ctx.measureText(safeText);
    const padX = Math.round(fontSize * 0.75);
    const padY = Math.round(fontSize * 0.35);
    const boxW = Math.min(width * 0.88, metrics.width + padX * 2);
    const boxH = fontSize + padY * 2;
    const centerX = width / 2;
    const centerY =
      sub.position === "top"
        ? Math.round(height * 0.1)
        : sub.position === "cinema"
          ? Math.round(height * 0.93)
          : Math.round(height * 0.88);

    ctx.fillStyle = theme.palette.subtitleBg;
    ctx.beginPath();
    const rx = centerX - boxW / 2;
    const ry = centerY - boxH / 2;
    const r = Math.round(fontSize * 0.25);
    ctx.roundRect(rx, ry, boxW, boxH, r);
    ctx.fill();

    ctx.fillStyle = theme.palette.subtitleText;
    ctx.fillText(safeText, centerX, centerY, width * 0.84);
    ctx.restore();
  }

  // Fade / dip-to-black transition overlay
  if (opts.fadeBlackAlpha && opts.fadeBlackAlpha > 0.001) {
    ctx.fillStyle = `rgba(0,0,0,${Math.max(0, Math.min(1, opts.fadeBlackAlpha)).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }
}
