import type { InterpolationMode, LoopMode, Vec3 } from "@omega/html6-ir";

export function clamp01(t: number): number {
  return t <= 0 ? 0 : t >= 1 ? 1 : t;
}

export function easeValue(t: number, mode: InterpolationMode): number {
  const x = clamp01(t);
  if (mode === "step") return x < 1 ? 0 : 1;
  if (mode === "linear") return x;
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
