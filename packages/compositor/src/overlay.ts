import type { ColorGradePreset } from "@omega/html6-ir";
import type { ThemePack } from "@omega/html6-themes";

export interface OverlaySubtitleItem {
  text: string;
  lang: string;
  position: "bottom" | "top" | "cinema";
}

export type CompositionGuideMode = "none" | "thirds" | "safe";

export interface OverlayDrawOptions {
  width: number;
  height: number;
  theme: ThemePack;
  subtitles: readonly OverlaySubtitleItem[];
  vignetteIntensity?: number;
  bloomIntensity?: number;
  grainIntensity?: number;
  colorGrade?: ColorGradePreset;
  guides?: CompositionGuideMode;
  fadeBlackAlpha?: number;
  letterbox?: boolean;
  frameSeed?: number;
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

export function sanitizeSubtitleForCanvas(text: string): string {
  return text.replace(/<[^>]*>/g, "").replace(/[\u0000-\u001F\u007F]/g, "").trim();
}

function applyColorGradeOverlay(ctx: CanvasRenderingContext2D, width: number, height: number, grade: ColorGradePreset): void {
  if (grade === "none") return;
  ctx.save();
  if (grade === "warm") {
    ctx.globalCompositeOperation = "soft-light";
    ctx.fillStyle = "rgba(255, 178, 102, 0.28)";
    ctx.fillRect(0, 0, width, height);
  } else if (grade === "cool") {
    ctx.globalCompositeOperation = "soft-light";
    ctx.fillStyle = "rgba(82, 162, 245, 0.28)";
    ctx.fillRect(0, 0, width, height);
  } else if (grade === "sepia") {
    ctx.globalCompositeOperation = "color";
    ctx.fillStyle = "rgba(148, 108, 66, 0.72)";
    ctx.fillRect(0, 0, width, height);
  } else if (grade === "noir") {
    ctx.globalCompositeOperation = "saturation";
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, width, height);
    ctx.globalCompositeOperation = "soft-light";
    ctx.fillStyle = "rgba(20, 20, 24, 0.35)";
    ctx.fillRect(0, 0, width, height);
  } else if (grade === "vibrant") {
    ctx.globalCompositeOperation = "overlay";
    ctx.fillStyle = "rgba(255, 120, 170, 0.12)";
    ctx.fillRect(0, 0, width, height);
  }
  ctx.restore();
}

function applyDeterministicFilmGrain(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  intensity: number,
  seed: number
): void {
  if (intensity <= 0.005) return;
  // Sparse deterministic grain specks so performance stays fast even in software canvas
  ctx.save();
  const count = Math.min(4000, Math.round((width * height) / 280 * intensity));
  let s = (seed ^ 0x9e3779b9) >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const alpha = Math.min(0.28, intensity * 0.9);
  for (let i = 0; i < count; i++) {
    const x = Math.floor(rand() * width);
    const y = Math.floor(rand() * height);
    const bright = rand() > 0.5;
    ctx.fillStyle = bright ? `rgba(255,255,255,${alpha.toFixed(3)})` : `rgba(0,0,0,${alpha.toFixed(3)})`;
    ctx.fillRect(x, y, 2, 2);
  }
  ctx.restore();
}

function drawCompositionGuides(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  mode: CompositionGuideMode
): void {
  if (mode === "none") return;
  ctx.save();
  ctx.strokeStyle = "rgba(56, 189, 248, 0.55)";
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 4]);

  if (mode === "thirds") {
    for (const frac of [1 / 3, 2 / 3]) {
      const x = Math.round(width * frac) + 0.5;
      const y = Math.round(height * frac) + 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
  } else if (mode === "safe") {
    // 90% Action Safe & 80% Title Safe broadcast boxes
    const ax = width * 0.05;
    const ay = height * 0.05;
    ctx.strokeRect(ax, ay, width * 0.9, height * 0.9);
    ctx.strokeStyle = "rgba(250, 204, 21, 0.65)";
    const tx = width * 0.1;
    const ty = height * 0.1;
    ctx.strokeRect(tx, ty, width * 0.8, height * 0.8);
  }
  ctx.restore();
}

/**
 * Draws post-tonemap 2D overlays (color grading, bloom glow, deterministic film grain,
 * vignette, cinema letterbox, composition guides, transitions, and sanitized multi-script subtitles).
 */
export function drawOverlaysToCanvas2D(ctx: CanvasRenderingContext2D, opts: OverlayDrawOptions): void {
  const { width, height, theme } = opts;

  // Color grading pass
  if (opts.colorGrade && opts.colorGrade !== "none") {
    applyColorGradeOverlay(ctx, width, height, opts.colorGrade);
  }

  // Soft highlight bloom glow
  const bloom = opts.bloomIntensity ?? 0;
  if (bloom > 0.05) {
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    const grad = ctx.createRadialGradient(width * 0.5, height * 0.35, 0, width * 0.5, height * 0.35, width * 0.65);
    grad.addColorStop(0, `rgba(255, 240, 210, ${Math.min(0.28, bloom * 0.32).toFixed(3)})`);
    grad.addColorStop(1, "rgba(255, 240, 210, 0)");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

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

  // Deterministic film grain
  const grain = opts.grainIntensity ?? theme.postDefaults.grain;
  if (grain > 0.01) {
    applyDeterministicFilmGrain(ctx, width, height, grain, opts.frameSeed ?? 42);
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

  // Optional director composition guides (preview/inspection)
  if (opts.guides && opts.guides !== "none") {
    drawCompositionGuides(ctx, width, height, opts.guides);
  }

  // Fade / dip-to-black transition overlay
  if (opts.fadeBlackAlpha && opts.fadeBlackAlpha > 0.001) {
    ctx.fillStyle = `rgba(0,0,0,${Math.max(0, Math.min(1, opts.fadeBlackAlpha)).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }
}
