import type { ColorGradePreset, EffectIR } from "@omega/html6-ir";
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
  effects?: readonly EffectIR[];
  sceneLocalFrame?: number;
  fps?: number;
  sceneSeed?: number;
  vignetteIntensity?: number;
  bloomIntensity?: number;
  grainIntensity?: number;
  colorGrade?: ColorGradePreset;
  guides?: CompositionGuideMode;
  fadeBlackAlpha?: number;
  letterbox?: boolean;
  transparent?: boolean;
  /** Skip CPU color-grade/bloom/vignette/grain when already applied in WebGL2 GPU post-processing. */
  skipPostPasses?: boolean;
  /** Split overlay rendering around midground <h6-video> and <h6-graphic> layers. */
  layerPass?: "all" | "pre-video" | "post-video" | "post-graphic";
  frameSeed?: number;
  bpm?: number;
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

function mulberry32(seed: number): () => number {
  let s = (seed ^ 0x9e3779b9) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function easeOutCubic(x: number): number {
  const t = Math.max(0, Math.min(1, x));
  return 1 - Math.pow(1 - t, 3);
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
    ctx.fillStyle = "rgba(255, 120, 170, 0.14)";
    ctx.fillRect(0, 0, width, height);
  }
  ctx.restore();
}

/**
 * Deterministic multi-burst aerial fireworks VFX (additive screen/lighter glow, rising comet
 * rockets, multi-ring radial peony bursts with ballistic gravity & crackle glints).
 */
function drawFireworksVfx(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effect: EffectIR,
  localFrame: number,
  fps: number,
  seed: number
): void {
  const elapsedSec = Math.max(0, (localFrame - effect.startFrame) / fps);
  const durSec = Math.max(0.5, (effect.endFrame - effect.startFrame) / fps);
  const intensity = Math.max(0.2, Math.min(2.0, effect.intensity));
  const burstCount = Math.max(5, Math.round(durSec * 1.65 * intensity));
  const rand = mulberry32(seed + 4109);

  const palettes: Array<[string, string, string]> = [
    ["#fff3b0", "#ffd166", "#ff8c42"],
    ["#ffe5f1", "#ff4d94", "#c9184a"],
    ["#e0f7ff", "#38bdf8", "#6366f1"],
    ["#ecfdf5", "#34d399", "#059669"],
    ["#fff1e6", "#fb7185", "#f59e0b"]
  ];

  ctx.save();
  ctx.globalCompositeOperation = "lighter";

  for (let b = 0; b < burstCount; b++) {
    const launchTime = (b / burstCount) * Math.max(0.2, durSec - 1.2) + rand() * 0.35;
    const riseDur = 0.42 + rand() * 0.22;
    const burstTime = launchTime + riseDur;
    const burstLife = 1.65 + rand() * 0.55;
    const bx = width * (0.14 + rand() * 0.72);
    const by = height * (0.16 + rand() * 0.32);
    const radiusScale = Math.min(width, height) * (0.15 + rand() * 0.14) * Math.sqrt(intensity);
    const pal = palettes[b % palettes.length]!;
    const sparkCount = 42 + Math.floor(rand() * 24);
    const burstSeed = seed + b * 997;

    // 1. Rising rocket comet trail
    if (elapsedSec >= launchTime && elapsedSec < burstTime) {
      const u = (elapsedSec - launchTime) / riseDur;
      const eased = 1 - Math.pow(1 - u, 2);
      const rx = bx + Math.sin(u * Math.PI * 2 + b) * 6;
      const ry = height * 0.88 + (by - height * 0.88) * eased;
      const prevRy = height * 0.88 + (by - height * 0.88) * Math.max(0, eased - 0.14);

      const trailGrad = ctx.createLinearGradient(rx, prevRy, rx, ry);
      trailGrad.addColorStop(0, "rgba(255,220,150,0)");
      trailGrad.addColorStop(1, "rgba(255,245,200,0.95)");
      ctx.strokeStyle = trailGrad;
      ctx.lineWidth = Math.max(2, width * 0.0028);
      ctx.beginPath();
      ctx.moveTo(rx, prevRy);
      ctx.lineTo(rx, ry);
      ctx.stroke();

      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(rx, ry, Math.max(2.5, width * 0.0032), 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Aerial peony burst + radial trails + gravity drop + crackle glints
    if (elapsedSec >= burstTime && elapsedSec <= burstTime + burstLife) {
      const dt = elapsedSec - burstTime;
      const t = dt / burstLife;
      const alpha = Math.pow(1 - t, 1.35);

      // Initial bright flash halo illuminating the sky
      if (t < 0.35) {
        const flashA = (1 - t / 0.35) * 0.42;
        const flashR = radiusScale * (0.45 + t * 1.6);
        const halo = ctx.createRadialGradient(bx, by, 0, bx, by, flashR);
        halo.addColorStop(0, `rgba(255, 252, 235, ${flashA.toFixed(3)})`);
        halo.addColorStop(0.35, `${pal[1]}55`);
        halo.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(bx, by, flashR, 0, Math.PI * 2);
        ctx.fill();
      }

      const sr = mulberry32(burstSeed);
      for (let s = 0; s < sparkCount; s++) {
        const angle = (s / sparkCount) * Math.PI * 2 + (sr() - 0.5) * 0.14;
        const ring = s % 3 === 0 ? 0.58 : 1.0;
        const speed = (0.55 + sr() * 0.55) * radiusScale * ring;
        const drag = 1 - Math.exp(-dt * 2.5);
        const prevDrag = 1 - Math.exp(-Math.max(0, dt - 0.085) * 2.5);
        const gravity = height * 0.11;

        const sx = bx + Math.cos(angle) * speed * drag;
        const sy = by + Math.sin(angle) * speed * drag + 0.5 * gravity * dt * dt;
        const px = bx + Math.cos(angle) * speed * prevDrag;
        const py = by + Math.sin(angle) * speed * prevDrag + 0.5 * gravity * Math.max(0, dt - 0.085) ** 2;

        // Shimmer flicker near tail
        const twinkle = t > 0.45 ? 0.55 + 0.45 * Math.sin(elapsedSec * 32 + s * 2.7) : 1.0;
        const sparkAlpha = Math.max(0, Math.min(1, alpha * twinkle));

        ctx.strokeStyle = s % 4 === 0 ? pal[0] : s % 2 === 0 ? pal[1] : pal[2];
        ctx.globalAlpha = sparkAlpha * 0.85;
        ctx.lineWidth = Math.max(1.4, width * 0.0022 * (1 - t * 0.5));
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(sx, sy);
        ctx.stroke();

        ctx.fillStyle = pal[0];
        ctx.globalAlpha = sparkAlpha;
        ctx.beginPath();
        ctx.arc(sx, sy, Math.max(1.6, width * 0.0024 * (1 - t * 0.45)), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  ctx.restore();
}

/**
 * Deterministic spinning festive confetti ribbons & golden bokeh particles.
 */
function drawConfettiVfx(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effect: EffectIR,
  localFrame: number,
  fps: number,
  seed: number
): void {
  const elapsedSec = Math.max(0, (localFrame - effect.startFrame) / fps);
  const intensity = Math.max(0.2, Math.min(2.0, effect.intensity));
  const count = Math.round(95 * intensity);
  const rand = mulberry32(seed + 8821);
  const colors = ["#ffd166", "#ff4d94", "#38bdf8", "#a78bfa", "#34d399", "#fff3b0"];

  ctx.save();
  for (let i = 0; i < count; i++) {
    const x0 = rand() * width;
    const y0 = rand() * height;
    const fallSpeed = height * (0.14 + rand() * 0.16);
    const swayAmp = width * (0.015 + rand() * 0.025);
    const swayFreq = 1.2 + rand() * 2.4;
    const phase = rand() * Math.PI * 2;
    const spinSpeed = 3.0 + rand() * 5.0;
    const rw = Math.max(5, width * (0.0055 + rand() * 0.005));
    const rh = rw * (0.45 + rand() * 0.35);

    const x = (x0 + Math.sin(elapsedSec * swayFreq + phase) * swayAmp + width) % width;
    const y = (y0 + elapsedSec * fallSpeed) % (height + 40) - 20;
    const rot = elapsedSec * spinSpeed + phase;
    const flip = Math.cos(elapsedSec * spinSpeed * 1.3 + phase);

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(rot);
    ctx.scale(1, Math.max(0.2, Math.abs(flip)));
    ctx.fillStyle = colors[i % colors.length]!;
    ctx.globalAlpha = 0.85;
    ctx.fillRect(-rw / 2, -rh / 2, rw, rh);
    ctx.restore();
  }
  ctx.restore();
}

/**
 * Anamorphic horizontal cinema lens flare & hexagonal bokeh ghosts.
 */
function drawLensFlareVfx(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effect: EffectIR,
  localFrame: number,
  fps: number
): void {
  const elapsedSec = Math.max(0, (localFrame - effect.startFrame) / fps);
  const intensity = Math.max(0.1, Math.min(2.0, effect.intensity));
  const fx = width * (0.5 + Math.sin(elapsedSec * 0.45) * 0.18);
  const fy = height * (0.28 + Math.cos(elapsedSec * 0.35) * 0.05);
  const accent = typeof effect.params.color === "string" ? effect.params.color : "#ffd166";

  ctx.save();
  ctx.globalCompositeOperation = "screen";

  // Horizontal anamorphic streak
  const streakW = width * 0.85;
  const streakH = Math.max(8, height * 0.025);
  const sGrad = ctx.createLinearGradient(fx - streakW / 2, fy, fx + streakW / 2, fy);
  sGrad.addColorStop(0, "rgba(255,255,255,0)");
  sGrad.addColorStop(0.42, `${accent}33`);
  sGrad.addColorStop(0.5, `rgba(255,255,255,${Math.min(0.65, 0.38 * intensity).toFixed(3)})`);
  sGrad.addColorStop(0.58, `${accent}33`);
  sGrad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = sGrad;
  ctx.fillRect(fx - streakW / 2, fy - streakH / 2, streakW, streakH);

  // Core sunburst + subtle bokeh ghosts along axis through frame center
  const cx = width * 0.5;
  const cy = height * 0.5;
  for (const ghost of [
    { t: 0.0, r: height * 0.14, a: 0.25 * intensity },
    { t: -0.45, r: height * 0.06, a: 0.14 * intensity },
    { t: -1.1, r: height * 0.09, a: 0.1 * intensity }
  ]) {
    const gx = cx + (fx - cx) * ghost.t;
    const gy = cy + (fy - cy) * ghost.t;
    const rad = ctx.createRadialGradient(gx, gy, 0, gx, gy, ghost.r);
    rad.addColorStop(0, `rgba(255, 244, 214, ${Math.min(0.5, ghost.a).toFixed(3)})`);
    rad.addColorStop(1, "rgba(255, 244, 214, 0)");
    ctx.fillStyle = rad;
    ctx.beginPath();
    ctx.arc(gx, gy, ghost.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

/**
 * Broadcast-grade kinetic motion graphics title card with eased slide-in, glowing typography,
 * animated expanding accent rule, corner framing ticks, and staggered subtext reveal.
 */
function drawKineticTitleVfx(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effect: EffectIR,
  localFrame: number,
  fps: number
): void {
  const headline = sanitizeSubtitleForCanvas(String(effect.params.text ?? ""));
  const subtext = sanitizeSubtitleForCanvas(String(effect.params.subtext ?? ""));
  if (!headline && !subtext) return;

  const elapsedSec = Math.max(0, (localFrame - effect.startFrame) / fps);
  const totalSec = Math.max(0.4, (effect.endFrame - effect.startFrame) / fps);
  const inT = easeOutCubic(elapsedSec / Math.min(0.55, totalSec * 0.35));
  const outT =
    elapsedSec > totalSec - 0.45
      ? 1 - easeOutCubic((elapsedSec - (totalSec - 0.45)) / 0.45)
      : 1;
  const alpha = Math.max(0, Math.min(1, inT * outT));
  if (alpha < 0.01) return;

  const accent = typeof effect.params.color === "string" && effect.params.color ? effect.params.color : "#ffd166";
  const lang = typeof effect.params.lang === "string" ? effect.params.lang : "en";
  const pos = String(effect.params.position ?? "center");
  const baseY =
    pos === "top" ? height * 0.24 : pos === "bottom" ? height * 0.77 : height * 0.5;
  const slideY = (1 - inT) * height * 0.045;
  const scale = 0.94 + inT * 0.06;

  const titleSize = Math.round(height * (headline.length <= 6 ? 0.145 : 0.078));
  const subSize = Math.round(height * 0.034);
  const ruleW = Math.min(width * 0.52, Math.max(width * 0.18, headline.length * titleSize * 0.48)) * inT;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(width / 2, baseY + slideY);
  ctx.scale(scale, scale);

  // Subtle dark glass backing band for crisp contrast over bright fireworks
  const panelW = Math.min(width * 0.86, Math.max(ruleW + width * 0.12, width * 0.42));
  const panelH = titleSize * 1.55 + (subtext ? subSize * 1.9 : 0) + 28;
  const bgGrad = ctx.createLinearGradient(-panelW / 2, 0, panelW / 2, 0);
  bgGrad.addColorStop(0, "rgba(8, 12, 22, 0)");
  bgGrad.addColorStop(0.18, "rgba(8, 12, 22, 0.56)");
  bgGrad.addColorStop(0.82, "rgba(8, 12, 22, 0.56)");
  bgGrad.addColorStop(1, "rgba(8, 12, 22, 0)");
  ctx.fillStyle = bgGrad;
  ctx.fillRect(-panelW / 2, -panelH / 2, panelW, panelH);

  // Animated top & bottom accent lines
  const lineGrad = ctx.createLinearGradient(-ruleW / 2, 0, ruleW / 2, 0);
  lineGrad.addColorStop(0, "rgba(255,255,255,0)");
  lineGrad.addColorStop(0.5, accent);
  lineGrad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = lineGrad;
  ctx.fillRect(-ruleW / 2, -panelH / 2 + 8, ruleW, 2.5);
  ctx.fillRect(-ruleW / 2, panelH / 2 - 10, ruleW, 2.5);

  // Glowing headline
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  if (headline) {
    ctx.font = `800 ${titleSize}px ${fontForLang(lang)}`;
    ctx.shadowColor = accent;
    ctx.shadowBlur = Math.round(titleSize * 0.35);
    ctx.fillStyle = "#ffffff";
    const headlineY = subtext ? -subSize * 0.72 : 0;
    ctx.fillText(headline, 0, headlineY, width * 0.84);
  }

  // Staggered subtext reveal
  if (subtext) {
    const subIn = easeOutCubic(Math.max(0, elapsedSec - 0.16) / 0.45);
    ctx.globalAlpha = alpha * subIn;
    ctx.shadowColor = "rgba(0,0,0,0.85)";
    ctx.shadowBlur = 8;
    ctx.font = `600 ${subSize}px ${fontForLang(lang)}`;
    ctx.fillStyle = accent;
    ctx.fillText(subtext, 0, titleSize * 0.56, width * 0.82);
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
  ctx.save();
  const count = Math.min(4000, Math.round(((width * height) / 280) * intensity));
  const rand = mulberry32(seed);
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
 * Expanding geometric shockwave rings & radial light rays for HyperFrames-style beat impacts.
 */
function drawRingBurstVfx(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effect: EffectIR,
  localFrame: number,
  fps: number
): void {
  const elapsedSec = Math.max(0, (localFrame - effect.startFrame) / fps);
  const totalSec = Math.max(0.3, (effect.endFrame - effect.startFrame) / fps);
  const t = Math.min(1, elapsedSec / Math.min(1.1, totalSec));
  if (t >= 1) return;

  const eased = easeOutCubic(t);
  const alpha = Math.pow(1 - t, 1.45) * Math.min(1.2, effect.intensity);
  const accent = typeof effect.params.color === "string" && effect.params.color ? effect.params.color : "#ffd166";
  const cx = width * 0.5;
  const cy = height * 0.5;
  const maxR = Math.min(width, height) * 0.48;

  ctx.save();
  ctx.globalCompositeOperation = "lighter";

  // Primary & secondary concentric shockwave rings
  for (const [delay, lineW, scale] of [
    [0, 5.5, 1.0],
    [0.09, 2.5, 0.78]
  ] as const) {
    const rt = Math.max(0, Math.min(1, (t - delay) / (1 - delay)));
    if (rt <= 0) continue;
    const re = easeOutCubic(rt);
    const r = maxR * (0.08 + re * 0.92) * scale;
    ctx.strokeStyle = accent;
    ctx.globalAlpha = Math.max(0, (1 - rt) * alpha * 0.9);
    ctx.lineWidth = Math.max(1, lineW * (1 - rt * 0.6));
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
  }

  // 16 crisp radial motion-graphics ticks expanding outward
  const rayCount = 16;
  ctx.strokeStyle = "#ffffff";
  ctx.globalAlpha = alpha * 0.7;
  ctx.lineWidth = 2;
  for (let i = 0; i < rayCount; i++) {
    const a = (i / rayCount) * Math.PI * 2;
    const r0 = maxR * (0.14 + eased * 0.68);
    const r1 = r0 + maxR * 0.12 * (1 - eased * 0.65);
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
    ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Deterministic stop-motion cardstock / craft-paper fiber & crease texture overlay stepped at
 * `posterize-fps` (default 8 fps) so collage explainers feel tactile and hand-animated.
 */
function drawPaperTextureVfx(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effect: EffectIR,
  localFrame: number,
  fps: number,
  seed: number
): void {
  const intensity = Math.max(0.05, Math.min(2.0, effect.intensity));
  const posterizeFps =
    typeof effect.params.posterizeFps === "number" && effect.params.posterizeFps > 0
      ? effect.params.posterizeFps
      : 8;
  const stepBucket = Math.floor((Math.max(0, localFrame) * posterizeFps) / Math.max(1, fps));
  const rand = mulberry32(seed + stepBucket * 7919 + 31337);
  const tint = typeof effect.params.color === "string" && effect.params.color ? effect.params.color : "#f4ebd0";

  ctx.save();
  // Warm/cool subtle paper wash
  ctx.globalCompositeOperation = "soft-light";
  ctx.fillStyle = tint;
  ctx.globalAlpha = Math.min(0.32, 0.14 * intensity);
  ctx.fillRect(0, 0, width, height);

  // Organic paper fibers & subtle halftone flecks stepped at stop-motion cadence
  ctx.globalCompositeOperation = "multiply";
  const fiberCount = Math.round(140 * Math.min(1.5, intensity));
  for (let i = 0; i < fiberCount; i++) {
    const x = rand() * width;
    const y = rand() * height;
    const len = (6 + rand() * 24) * (width / 1280);
    const ang = rand() * Math.PI * 2;
    ctx.strokeStyle = i % 3 === 0 ? "rgba(62, 48, 34, 0.16)" : "rgba(110, 92, 72, 0.11)";
    ctx.lineWidth = Math.max(0.6, (0.7 + rand() * 1.1) * (width / 1280));
    ctx.globalAlpha = Math.min(0.55, (0.18 + rand() * 0.25) * intensity);
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    ctx.stroke();
  }

  // Subtle folded paper crease highlights
  ctx.globalCompositeOperation = "overlay";
  const creaseCount = Math.max(2, Math.round(4 * Math.min(1.5, intensity)));
  for (let c = 0; c < creaseCount; c++) {
    const x0 = rand() * width;
    const y0 = rand() * height;
    const ang = (rand() - 0.5) * Math.PI;
    const span = Math.max(width, height) * (0.25 + rand() * 0.45);
    ctx.strokeStyle = c % 2 === 0 ? "rgba(255, 255, 255, 0.14)" : "rgba(40, 32, 24, 0.12)";
    ctx.lineWidth = Math.max(1, 1.5 * (width / 1280));
    ctx.globalAlpha = Math.min(0.4, 0.2 * intensity);
    ctx.beginPath();
    ctx.moveTo(x0 - Math.cos(ang) * span * 0.5, y0 - Math.sin(ang) * span * 0.5);
    ctx.lineTo(x0 + Math.cos(ang) * span * 0.5, y0 + Math.sin(ang) * span * 0.5);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Deterministic stop-motion "paper boil" overlay stepped at `posterize-fps` (default 8 fps):
 * adds stepped organic ink speckles and hand-cut frame edge wobble for authentic collage energy.
 */
function drawPaperBoilVfx(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effect: EffectIR,
  localFrame: number,
  fps: number,
  seed: number
): void {
  const intensity = Math.max(0.05, Math.min(2.0, effect.intensity));
  const posterizeFps =
    typeof effect.params.posterizeFps === "number" && effect.params.posterizeFps > 0
      ? effect.params.posterizeFps
      : 8;
  const stepBucket = Math.floor((Math.max(0, localFrame) * posterizeFps) / Math.max(1, fps));
  const rand = mulberry32(seed + stepBucket * 104729 + 551);
  const scale = width / 1280;

  ctx.save();
  // Stepped print-registration ink dust & paper flecks
  const speckCount = Math.round(90 * Math.min(1.6, intensity));
  for (let i = 0; i < speckCount; i++) {
    const x = rand() * width;
    const y = rand() * height;
    const r = (0.7 + rand() * 1.9) * scale;
    ctx.fillStyle = i % 4 === 0 ? "rgba(255, 252, 240, 0.24)" : "rgba(24, 20, 16, 0.2)";
    ctx.globalAlpha = Math.min(0.65, (0.22 + rand() * 0.32) * intensity);
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Hand-cut stepped framing border jitter (subtle rough cutout edge around viewport)
  const inset = Math.max(2, Math.round(4 * scale * Math.min(1.5, intensity)));
  const jx = (rand() - 0.5) * 3 * scale * intensity;
  const jy = (rand() - 0.5) * 3 * scale * intensity;
  ctx.strokeStyle = typeof effect.params.color === "string" && effect.params.color ? effect.params.color : "rgba(245, 240, 226, 0.22)";
  ctx.lineWidth = Math.max(1, 2 * scale);
  ctx.globalAlpha = Math.min(0.45, 0.24 * intensity);
  ctx.strokeRect(inset + jx, inset + jy, width - inset * 2, height - inset * 2);
  ctx.restore();
}

/**
 * Directional shutter-smear motion blur & kinetic speed-streak overlay for fast whip-pans,
 * zooms, and After Effects-style kinetic typography transitions.
 */
function drawDirectionalMotionBlurVfx(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effect: EffectIR,
  localFrame: number,
  fps: number,
  seed: number
): void {
  const span = Math.max(1, effect.endFrame - effect.startFrame);
  const progress = Math.max(0, Math.min(1, (localFrame - effect.startFrame) / Math.max(1, span - 1)));
  // Bell-curve velocity envelope so short whip spans ramp cleanly up & settle back to 0
  const env = span <= Math.round(fps * 0.9) ? Math.sin(progress * Math.PI) : 1;
  const strength = Math.max(0, Math.min(2, effect.intensity)) * env;
  if (strength < 0.01) return;

  const angleDeg = typeof effect.params.angle === "number" ? effect.params.angle : 0;
  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const maxOffset = Math.min(width, height) * 0.028 * strength;

  ctx.save();
  // 1. Multi-tap directional shutter ghosting when backed by a real canvas surface
  if (ctx.canvas && typeof ctx.drawImage === "function") {
    try {
      const taps = 4;
      for (let t = 1; t <= taps; t++) {
        const frac = t / taps;
        const offX = dx * maxOffset * frac;
        const offY = dy * maxOffset * frac;
        ctx.globalAlpha = Math.min(0.24, (0.16 / t) * strength);
        ctx.drawImage(ctx.canvas, offX, offY);
        ctx.drawImage(ctx.canvas, -offX, -offY);
      }
    } catch {
      // Ignore in headless mock Canvas2D environments
    }
  }

  // 2. Subtle directional kinetic speed streaks along motion axis
  const rand = mulberry32(seed + localFrame * 4099 + 17);
  const streakCount = Math.round(18 * Math.min(1.5, strength));
  ctx.globalCompositeOperation = "lighter";
  ctx.strokeStyle =
    typeof effect.params.color === "string" && effect.params.color ? effect.params.color : "rgba(255,255,255,0.22)";
  for (let i = 0; i < streakCount; i++) {
    const sx = rand() * width;
    const sy = rand() * height;
    const len = (40 + rand() * 140) * (Math.min(width, height) / 720) * Math.min(1.4, strength);
    ctx.lineWidth = Math.max(1, (1 + rand() * 1.6) * (width / 1280));
    ctx.globalAlpha = Math.min(0.32, (0.08 + rand() * 0.14) * strength);
    ctx.beginPath();
    ctx.moveTo(sx - dx * len * 0.5, sy - dy * len * 0.5);
    ctx.lineTo(sx + dx * len * 0.5, sy + dy * len * 0.5);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Musical BPM-synced beat strobe/flash overlay for kinetic typography & high-energy Shorts.
 */
function drawBeatFlashVfx(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  effect: EffectIR,
  localFrame: number,
  fps: number,
  fallbackBpm?: number
): void {
  const bpm =
    typeof effect.params.bpm === "number" && effect.params.bpm > 0
      ? effect.params.bpm
      : fallbackBpm && fallbackBpm > 0
        ? fallbackBpm
        : 120;
  const elapsedSec = Math.max(0, (localFrame - effect.startFrame) / Math.max(1, fps));
  const beatFloat = (elapsedSec * bpm) / 60;
  const beatPhase = beatFloat - Math.floor(beatFloat);
  const pulse = Math.pow(1 - beatPhase, 4);
  const alpha = Math.min(0.75, pulse * Math.max(0, Math.min(2, effect.intensity)) * 0.45);
  if (alpha < 0.008) return;

  const color = typeof effect.params.color === "string" && effect.params.color ? effect.params.color : "#ffffff";
  ctx.save();
  ctx.globalCompositeOperation = "screen";
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
}

/**
 * Draws post-tonemap 2D VFX, motion graphics, and overlays (fireworks, confetti, lens flares,
 * shockwave ring-bursts, paper-texture, paper-boil, motion-blur, beat-flash, color grading,
 * bloom glow, deterministic film grain, vignette, cinema letterbox, kinetic titles, composition
 * guides, transitions, and sanitized subtitles).
 */
export function drawOverlaysToCanvas2D(ctx: CanvasRenderingContext2D, opts: OverlayDrawOptions): void {
  const { width, height, theme } = opts;
  const localFrame = opts.sceneLocalFrame ?? 0;
  const fps = opts.fps ?? 24;
  const baseSeed = opts.sceneSeed ?? opts.frameSeed ?? 42;
  const activeEffects = opts.effects ?? [];
  const layerPass = opts.layerPass ?? "all";

  // 0. Post-graphic kinetic VFX pass (runs after <h6-graphic> so motion-blur & beat-flash affect typography)
  if (layerPass === "post-graphic") {
    for (const eff of activeEffects) {
      if (eff.type === "motion-blur") {
        drawDirectionalMotionBlurVfx(ctx, width, height, eff, localFrame, fps, baseSeed);
      } else if (eff.type === "beat-flash") {
        drawBeatFlashVfx(ctx, width, height, eff, localFrame, fps, opts.bpm);
      }
    }
    return;
  }

  // 1a. Background/aerial VFX (behind midground character <h6-video>)
  if (layerPass === "all" || layerPass === "pre-video") {
    for (const eff of activeEffects) {
      if (eff.type === "fireworks") {
        drawFireworksVfx(ctx, width, height, eff, localFrame, fps, baseSeed);
      } else if (eff.type === "lens-flare") {
        drawLensFlareVfx(ctx, width, height, eff, localFrame, fps);
      } else if (eff.type === "ring-burst") {
        drawRingBurstVfx(ctx, width, height, eff, localFrame, fps);
      }
    }
    if (layerPass === "pre-video") return;
  }

  // 1b. Foreground particle & collage texture VFX (in front of midground character <h6-video>)
  for (const eff of activeEffects) {
    if (eff.type === "confetti") {
      drawConfettiVfx(ctx, width, height, eff, localFrame, fps, baseSeed);
    } else if (eff.type === "paper-texture") {
      drawPaperTextureVfx(ctx, width, height, eff, localFrame, fps, baseSeed);
    } else if (eff.type === "paper-boil") {
      drawPaperBoilVfx(ctx, width, height, eff, localFrame, fps, baseSeed);
    } else if (layerPass === "all" && eff.type === "motion-blur") {
      drawDirectionalMotionBlurVfx(ctx, width, height, eff, localFrame, fps, baseSeed);
    } else if (layerPass === "all" && eff.type === "beat-flash") {
      drawBeatFlashVfx(ctx, width, height, eff, localFrame, fps, opts.bpm);
    }
  }

  // 2-5. Full-frame color grading, bloom, vignette, and grain
  // Skipped on transparent alpha exports (preserves alpha=0) OR when already applied on GPU in WebGL2 post-processing
  if (!opts.transparent && !opts.skipPostPasses) {
    // 2. Color grading pass
    if (opts.colorGrade && opts.colorGrade !== "none") {
      applyColorGradeOverlay(ctx, width, height, opts.colorGrade);
    }

    // 3. Soft highlight bloom glow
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

    // 4. Vignette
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

    // 5. Deterministic film grain
    const grain = opts.grainIntensity ?? theme.postDefaults.grain;
    if (grain > 0.01) {
      applyDeterministicFilmGrain(ctx, width, height, grain, opts.frameSeed ?? 42);
    }
  }

  // 6. Optional cinema letterbox bars
  if (opts.letterbox) {
    const barH = Math.round(height * 0.09);
    ctx.fillStyle = "#000000";
    ctx.fillRect(0, 0, width, barH);
    ctx.fillRect(0, height - barH, width, barH);
  }

  // 7. Kinetic motion-graphics titles
  for (const eff of activeEffects) {
    if (eff.type === "title") {
      drawKineticTitleVfx(ctx, width, height, eff, localFrame, fps);
    }
  }

  // 8. Subtitles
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

  // 9. Optional director composition guides
  if (opts.guides && opts.guides !== "none") {
    drawCompositionGuides(ctx, width, height, opts.guides);
  }

  // 10. Fade / dip-to-black transition overlay
  if (opts.fadeBlackAlpha && opts.fadeBlackAlpha > 0.001) {
    ctx.fillStyle = `rgba(0,0,0,${Math.max(0, Math.min(1, opts.fadeBlackAlpha)).toFixed(3)})`;
    ctx.fillRect(0, 0, width, height);
  }
}
