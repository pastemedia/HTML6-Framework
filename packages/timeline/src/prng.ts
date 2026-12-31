/**
 * Deterministic seeded PRNG (Mulberry32 with SplitMix32 seed mixing).
 * Guarantees repeatable procedural noise (handheld camera, rain, grain)
 * at any arbitrary integer frame index regardless of seek order.
 */
export interface SeededRng {
  next(): number; // [0, 1)
  range(min: number, max: number): number;
  signed(): number; // [-1, 1)
}

function hashSeed(baseSeed: number, streamId: number, frame: number): number {
  let h = (baseSeed ^ 0x9e3779b9) >>> 0;
  h = Math.imul(h ^ (streamId >>> 0), 0x85ebca6b) >>> 0;
  h = Math.imul(h ^ (frame >>> 0), 0xc2b2ae35) >>> 0;
  h ^= h >>> 16;
  return h >>> 0;
}

export function createSeededRng(baseSeed: number, streamId = 0, frame = 0): SeededRng {
  let state = hashSeed(baseSeed, streamId, frame);
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range(min: number, max: number): number {
      return min + next() * (max - min);
    },
    signed(): number {
      return next() * 2 - 1;
    }
  };
}

/**
 * Smooth deterministic 1D value noise for continuous handheld camera drift.
 */
export function deterministicSmoothNoise(seed: number, streamId: number, t: number): number {
  const i0 = Math.floor(t);
  const frac = t - i0;
  const smooth = frac * frac * (3 - 2 * frac);
  const v0 = createSeededRng(seed, streamId, i0).signed();
  const v1 = createSeededRng(seed, streamId, i0 + 1).signed();
  return v0 + (v1 - v0) * smooth;
}
