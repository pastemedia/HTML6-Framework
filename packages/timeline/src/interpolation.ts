import type { InterpolationMode, LoopMode, Vec3 } from "@omega/html6-ir";

export function clamp01(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

/**
 * Evaluates a standard CSS cubic-bezier(x1, y1, x2, y2) curve via Newton-Raphson / bisection.
 */
export function evaluateCubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  x: number
): number {
  const clamped = clamp01(x);
  if (clamped === 0 || clamped === 1) return clamped;

  const sampleX = (u: number) => ((1 - 3 * x2 + 3 * x1) * u + (3 * x2 - 6 * x1)) * u * u + 3 * x1 * u;
  const sampleY = (u: number) => ((1 - 3 * y2 + 3 * y1) * u + (3 * y2 - 6 * y1)) * u * u + 3 * y1 * u;

  let lo = 0;
  let hi = 1;
  let u = clamped;
  for (let i = 0; i < 12; i++) {
    const sx = sampleX(u);
    if (Math.abs(sx - clamped) < 1e-5) break;
    if (sx < clamped) lo = u;
    else hi = u;
    u = (lo + hi) * 0.5;
  }
  return sampleY(u);
}

/**
 * Evaluates a damped harmonic spring curve (Remotion/Apple-style fluid physics settle).
 * Default parameters (`stiffness=180`, `damping=18`) give a crisp UI snap with gentle overshoot.
 */
export function evaluateSpring(t: number, stiffness = 180, damping = 18): number {
  const x = clamp01(t);
  if (x === 0) return 0;
  if (x === 1) return 1;
  const omega = Math.sqrt(Math.max(1, stiffness));
  const zeta = Math.max(0.05, damping / (2 * omega));
  // Scale dimensionless time so the spring settles cleanly near x = 1
  const sec = x * 0.9;
  if (zeta < 1) {
    const omegaD = omega * Math.sqrt(1 - zeta * zeta);
    const decay = Math.exp(-zeta * omega * sec);
    const raw =
      1 - decay * (Math.cos(omegaD * sec) + ((zeta * omega) / omegaD) * Math.sin(omegaD * sec));
    // Normalize endpoint slightly so x=1 hits 1.0 seamlessly
    return raw;
  }
  const decay = Math.exp(-omega * sec);
  return 1 - decay * (1 + omega * sec);
}

export function easeValue(
  t: number,
  mode: InterpolationMode,
  bezier?: readonly [number, number, number, number]
): number {
  const x = clamp01(t);
  if (bezier) {
    return evaluateCubicBezier(bezier[0], bezier[1], bezier[2], bezier[3], x);
  }
  if (mode === "step") return x < 1 ? 0 : 1;
  if (mode === "linear") return x;
  if (mode === "spring") return evaluateSpring(x);
  // Smooth cubic Hermite (ease-in-out)
  return x * x * (3 - 2 * x);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
}

/**
 * Evaluates local clip time with loop mode (once, repeat, pingpong).
 */
export function evaluateClipTime(localSeconds: number, clipDuration: number, speed: number, loop: LoopMode): number {
  const scaled = Math.max(0, localSeconds * speed);
  if (clipDuration <= 0) return scaled;
  if (loop === "once") {
    return Math.min(scaled, clipDuration);
  }
  if (loop === "repeat") {
    return scaled % clipDuration;
  }
  // pingpong
  const cycle = Math.floor(scaled / clipDuration);
  const rem = scaled % clipDuration;
  return cycle % 2 === 0 ? rem : clipDuration - rem;
}

/**
 * Computes normalized blend weight [0..1] for an action span with blend-in and blend-out windows.
 */
export function computeBlendWeight(
  localFrame: number,
  startFrame: number,
  endFrame: number,
  blendInFrames: number,
  blendOutFrames: number
): number {
  if (localFrame < startFrame || localFrame >= endFrame) return 0;
  let weight = 1;
  if (blendInFrames > 0) {
    const into = localFrame - startFrame;
    if (into < blendInFrames) {
      weight = Math.min(weight, (into + 0.5) / blendInFrames);
    }
  }
  if (blendOutFrames > 0) {
    const remaining = endFrame - localFrame;
    if (remaining <= blendOutFrames) {
      weight = Math.min(weight, Math.max(0, (remaining - 0.5) / blendOutFrames));
    }
  }
  return clamp01(weight);
}

/**
 * Quantizes an integer scene-local frame to a lower stop-motion cadence (e.g. 8 or 12 fps
 * inside a 24/30 fps film) for authentic collage / cutout "posterize time" playback.
 */
export function quantizeFrame(
  localFrame: number,
  fps: { readonly num: number; readonly den: number },
  posterizeFps?: number
): number {
  if (!posterizeFps || !Number.isFinite(posterizeFps) || posterizeFps <= 0) {
    return localFrame;
  }
  const filmFps = fps.num / Math.max(1, fps.den);
  if (posterizeFps >= filmFps) return localFrame;
  const step = filmFps / posterizeFps;
  const bucket = Math.floor(Math.max(0, localFrame) / step);
  return Math.max(0, Math.floor(bucket * step));
}

/**
 * Deterministic seeded micro-jitter ("paper boil" / cutout wiggle) evaluated at a quantized
 * stop-motion step bucket so collage cutouts feel hand-animated without breaking determinism.
 */
export function computePaperBoilOffset(
  stepBucket: number,
  seed: number,
  boil: number
): { dx: number; dy: number; drz: number } {
  const amp = Math.max(0, Math.min(1, boil));
  if (amp <= 0) return { dx: 0, dy: 0, drz: 0 };
  const hash = (salt: number): number => {
    let x = ((stepBucket + 1) * 374761393 + seed * 668265263 + salt * 1442695041) | 0;
    x = Math.imul(x ^ (x >>> 13), 1274126177);
    x = x ^ (x >>> 16);
    return ((x >>> 0) / 4294967295) * 2 - 1; // [-1, 1]
  };
  return {
    dx: Number((hash(1) * 0.045 * amp).toFixed(5)),
    dy: Number((hash(2) * 0.045 * amp).toFixed(5)),
    drz: Number((hash(3) * 2.2 * amp).toFixed(4))
  };
}
