import type { RationalFps } from "./types.js";

export const STANDARD_FPS: Record<string, RationalFps> = {
  "24": { num: 24, den: 1 },
  "24/1": { num: 24, den: 1 },
  "25": { num: 25, den: 1 },
  "25/1": { num: 25, den: 1 },
  "30": { num: 30, den: 1 },
  "30/1": { num: 30, den: 1 },
  "29.97": { num: 30000, den: 1001 },
  "30000/1001": { num: 30000, den: 1001 },
  "23.976": { num: 24000, den: 1001 },
  "24000/1001": { num: 24000, den: 1001 },
  "60": { num: 60, den: 1 },
  "60/1": { num: 60, den: 1 }
};

function gcd(a: number, b: number): number {
  let x = Math.abs(Math.trunc(a));
  let y = Math.abs(Math.trunc(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

export function normalizeRationalFps(fps: RationalFps): RationalFps {
  if (!Number.isInteger(fps.num) || !Number.isInteger(fps.den) || fps.num <= 0 || fps.den <= 0) {
    throw new RangeError(`Invalid rational FPS: ${fps.num}/${fps.den}`);
  }
  const d = gcd(fps.num, fps.den);
  return { num: fps.num / d, den: fps.den / d };
}

export function parseRationalFps(input: string | number): RationalFps {
  const key = String(input).trim();
  const preset = STANDARD_FPS[key];
  if (preset) return preset;

  const fracMatch = /^(\d+)\s*\/\s*(\d+)$/.exec(key);
  if (fracMatch) {
    return normalizeRationalFps({
      num: Number(fracMatch[1]),
      den: Number(fracMatch[2])
    });
  }

  const num = Number(key);
  if (Number.isFinite(num) && num > 0) {
    if (Number.isInteger(num)) {
      return { num, den: 1 };
    }
    const scale = 1000;
    return normalizeRationalFps({ num: Math.round(num * scale), den: scale });
  }

  throw new RangeError(`Unable to parse FPS value "${input}"`);
}

export function fpsToFloat(fps: RationalFps): number {
  return fps.num / fps.den;
}

export function fpsToString(fps: RationalFps): string {
  return fps.den === 1 ? `${fps.num}` : `${fps.num}/${fps.den}`;
}

/**
 * Evaluate exact time in seconds for integer frame index n:
 * t = (n * den) / num
 */
export function frameToSeconds(frame: number, fps: RationalFps): number {
  return (frame * fps.den) / fps.num;
}

/**
 * Convert a duration string ("12s", "500ms", "48f", "2b" beats, or numeric seconds) to integer frames.
 */
export function parseTimeToFrames(input: string | number, fps: RationalFps, bpm?: number): number {
  if (typeof input === "number") {
    if (!Number.isFinite(input) || input < 0) {
      throw new RangeError(`Time value must be a non-negative finite number, got ${input}`);
    }
    return Math.round((input * fps.num) / fps.den);
  }

  const trimmed = input.trim();
  const frameMatch = /^(\d+)f$/i.exec(trimmed);
  if (frameMatch) {
    return Number(frameMatch[1]);
  }

  const beatMatch = /^(\d+(?:\.\d+)?)(?:b|beats?)$/i.exec(trimmed);
  if (beatMatch) {
    const tempo = bpm && Number.isFinite(bpm) && bpm > 0 ? bpm : 120;
    const seconds = (Number(beatMatch[1]) * 60) / tempo;
    return Math.round((seconds * fps.num) / fps.den);
  }

  const msMatch = /^(\d+(?:\.\d+)?)ms$/i.exec(trimmed);
  if (msMatch) {
    const seconds = Number(msMatch[1]) / 1000;
    return Math.round((seconds * fps.num) / fps.den);
  }

  const secMatch = /^(\d+(?:\.\d+)?)s?$/i.exec(trimmed);
  if (secMatch) {
    const seconds = Number(secMatch[1]);
    return Math.round((seconds * fps.num) / fps.den);
  }

  throw new RangeError(`Invalid time expression "${input}". Use s, ms, f, or b (e.g. "4s", "500ms", "24f", "2b").`);
}

/**
 * Half-open interval membership check: frame ∈ [startFrame, endFrame).
 */
export function isFrameInRange(frame: number, startFrame: number, endFrame: number): boolean {
  return frame >= startFrame && frame < endFrame;
}

/**
 * Exact audio sample count for a frame count at target sampleRate (default 48000 Hz).
 */
export function framesToAudioSamples(frames: number, fps: RationalFps, sampleRate = 48000): number {
  return Math.round((frames * sampleRate * fps.den) / fps.num);
}
