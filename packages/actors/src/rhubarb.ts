import type { Diagnostic } from "@omega/html6-ir";
import { validateLipSyncLanguage, type RhubarbMouthShape, type VisemeCue, type VisemeTrack } from "./lipsync.js";

export interface EnvelopeVisemeOptions {
  lang?: string;
  sampleRate?: number;
  windowSeconds?: number;
}

/**
 * Generates deterministic viseme cues from mono/stereo PCM samples using syllable energy
 * envelopes (used as an offline fallback when Rhubarb CLI binary is not installed, with
 * explicit language validation per Spec §8).
 */
export function generateEnvelopeVisemesFromPCM(
  samples: Float32Array,
  options: EnvelopeVisemeOptions = {}
): { track: VisemeTrack; diagnostics: Diagnostic[] } {
  const lang = options.lang ?? "en";
  const sampleRate = options.sampleRate ?? 48000;
  const windowSec = options.windowSeconds ?? 0.08;
  const { diagnostics } = validateLipSyncLanguage(lang, false);

  const winSamples = Math.max(1, Math.round(sampleRate * windowSec));
  const cues: VisemeCue[] = [];
  let prevShape: RhubarbMouthShape | undefined;
  let cueStart = 0;

  const shapeForRms = (rms: number): RhubarbMouthShape => {
    if (rms < 0.025) return "X";
    if (rms < 0.07) return "A";
    if (rms < 0.14) return "B";
    if (rms < 0.24) return "C";
    return "D";
  };

  for (let offset = 0; offset < samples.length; offset += winSamples) {
    const end = Math.min(samples.length, offset + winSamples);
    let sumSq = 0;
    for (let i = offset; i < end; i++) {
      const v = samples[i]!;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, end - offset));
    const shape = shapeForRms(rms);
    const t = offset / sampleRate;

    if (prevShape === undefined) {
      prevShape = shape;
      cueStart = t;
    } else if (shape !== prevShape) {
      cues.push({ start: Number(cueStart.toFixed(3)), end: Number(t.toFixed(3)), value: prevShape });
      prevShape = shape;
      cueStart = t;
    }
  }

  if (prevShape !== undefined) {
    cues.push({
      start: Number(cueStart.toFixed(3)),
      end: Number((samples.length / sampleRate).toFixed(3)),
      value: prevShape
    });
  }

  return {
    track: {
      lang,
      source: "manual",
      cues
    },
    diagnostics
  };
}
