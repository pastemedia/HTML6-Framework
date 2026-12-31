import { createSeededRng } from "@omega/html6-timeline";
import { encodeWavPCM16, MASTER_SAMPLE_RATE, type AudioBufferPCM } from "./wav.js";

/**
 * Generates deterministic MIT-licensed 48 kHz WAV audio stems for offline fixtures
 * (speech-like formant cadence, warm ambient chord bed, gentle breeze ambience).
 */
export function synthesizeSpeechStemWav(durationSeconds: number, baseFreqHz = 185, seed = 42): Uint8Array {
  const length = Math.round(durationSeconds * MASTER_SAMPLE_RATE);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const rng = createSeededRng(seed, 77, Math.round(baseFreqHz));

  for (let i = 0; i < length; i++) {
    const t = i / MASTER_SAMPLE_RATE;
    const syllableEnv = Math.pow(0.5 + 0.5 * Math.sin(2 * Math.PI * 3.4 * t), 1.6);
    const fadeIn = Math.min(1, t / 0.05);
    const fadeOut = Math.min(1, (durationSeconds - t) / 0.08);
    const pitch = baseFreqHz * (1 + 0.07 * Math.sin(2 * Math.PI * 1.1 * t));
    const formant =
      0.55 * Math.sin(2 * Math.PI * pitch * t) +
      0.28 * Math.sin(2 * Math.PI * pitch * 2.02 * t) +
      0.12 * Math.sin(2 * Math.PI * pitch * 3.01 * t) +
      0.03 * rng.signed();
    const sample = formant * syllableEnv * fadeIn * fadeOut * 0.42;
    left[i] = sample;
    right[i] = sample;
  }

  const pcm: AudioBufferPCM = { sampleRate: MASTER_SAMPLE_RATE, channels: 2, length, left, right };
  return encodeWavPCM16(pcm);
}

export function synthesizeMusicBedWav(durationSeconds: number, rootHz = 220): Uint8Array {
  const length = Math.round(durationSeconds * MASTER_SAMPLE_RATE);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  // Warm pentatonic progression
  const chords = [
    [rootHz, rootHz * 1.25, rootHz * 1.5],
    [rootHz * 1.125, rootHz * 1.5, rootHz * 1.875],
    [rootHz * 0.89, rootHz * 1.125, rootHz * 1.335],
    [rootHz, rootHz * 1.25, rootHz * 1.5]
  ];

  for (let i = 0; i < length; i++) {
    const t = i / MASTER_SAMPLE_RATE;
    const chordIdx = Math.floor(t / 4) % chords.length;
    const freqs = chords[chordIdx]!;
    const pulse = 0.75 + 0.25 * Math.sin(2 * Math.PI * 0.5 * t);
    const fadeIn = Math.min(1, t / 0.5);
    const fadeOut = Math.min(1, (durationSeconds - t) / 0.5);
    let sumL = 0;
    let sumR = 0;
    for (let k = 0; k < freqs.length; k++) {
      const f = freqs[k]!;
      sumL += Math.sin(2 * Math.PI * f * t) * 0.14;
      sumR += Math.sin(2 * Math.PI * (f * 1.003) * t + k * 0.4) * 0.14;
    }
    left[i] = sumL * pulse * fadeIn * fadeOut;
    right[i] = sumR * pulse * fadeIn * fadeOut;
  }

  const pcm: AudioBufferPCM = { sampleRate: MASTER_SAMPLE_RATE, channels: 2, length, left, right };
  return encodeWavPCM16(pcm);
}

export function synthesizeAmbienceWav(durationSeconds: number, seed = 99): Uint8Array {
  const length = Math.round(durationSeconds * MASTER_SAMPLE_RATE);
  const left = new Float32Array(length);
  const right = new Float32Array(length);
  const rngL = createSeededRng(seed, 1, 0);
  const rngR = createSeededRng(seed, 2, 0);
  let lpL = 0;
  let lpR = 0;

  for (let i = 0; i < length; i++) {
    const t = i / MASTER_SAMPLE_RATE;
    const breeze = 0.5 + 0.5 * Math.sin(2 * Math.PI * 0.18 * t);
    lpL = lpL * 0.96 + rngL.signed() * 0.04;
    lpR = lpR * 0.96 + rngR.signed() * 0.04;
    left[i] = lpL * breeze * 0.22;
    right[i] = lpR * breeze * 0.22;
  }

  const pcm: AudioBufferPCM = { sampleRate: MASTER_SAMPLE_RATE, channels: 2, length, left, right };
  return encodeWavPCM16(pcm);
}
