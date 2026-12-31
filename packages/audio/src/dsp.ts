import type { Vec3 } from "@omega/html6-ir";
import type { AudioBufferPCM } from "./wav.js";

export interface SpatialAudioParams {
  pan: number; // [-1, 1]
  attenuationDb: number; // <= 0 dB
  distanceMetres: number;
}

/**
 * Computes stereo pan and inverse-distance attenuation in dB for a 3D sound emitter
 * relative to the active camera position and look-at target (right-handed Y-up).
 */
export function computeSpatialAudioParams(
  sourcePos: Vec3,
  cameraPos: Vec3,
  cameraLookAt: Vec3,
  referenceDistance = 2.0,
  rolloff = 1.0
): SpatialAudioParams {
  const fx = cameraLookAt[0] - cameraPos[0];
  const fz = cameraLookAt[2] - cameraPos[2];
  const fLen = Math.max(1e-5, Math.hypot(fx, fz));
  // Camera right vector = forward × up(0,1,0) = (-fz, 0, fx) normalized? Wait: (fx,0,fz) x (0,1,0) = (-fz, 0, fx) -> wait:
  // right-handed: forward = (0,0,-1), up = (0,1,0) -> forward x up = (1,0,0)!
  // Let's check: (-(-1), 0, 0) = (1, 0, 0). Correct! rx = -fz / fLen, rz = fx / fLen.
  const rx = -fz / fLen;
  const rz = fx / fLen;

  const dx = sourcePos[0] - cameraPos[0];
  const dy = sourcePos[1] - cameraPos[1];
  const dz = sourcePos[2] - cameraPos[2];
  const dist = Math.max(0.1, Math.hypot(dx, dy, dz));

  const lateral = (dx * rx + dz * rz) / dist;
  const pan = Math.max(-1, Math.min(1, Number(lateral.toFixed(4))));

  const gainLinear = referenceDistance / (referenceDistance + rolloff * Math.max(0, dist - referenceDistance));
  const attenuationDb = Math.max(-36, Math.min(0, 20 * Math.log10(Math.max(1e-4, gainLinear))));

  return {
    pan,
    attenuationDb: Number(attenuationDb.toFixed(2)),
    distanceMetres: Number(dist.toFixed(3))
  };
}

/**
 * First-order high-pass filter removing low-frequency rumble (< cutoffHz) from dialogue stems.
 */
export function applyHighPassFilter(buf: AudioBufferPCM, cutoffHz = 80): AudioBufferPCM {
  const rc = 1 / (2 * Math.PI * cutoffHz);
  const dt = 1 / buf.sampleRate;
  const alpha = rc / (rc + dt);

  const left = new Float32Array(buf.length);
  const right = new Float32Array(buf.length);
  let prevInL = 0;
  let prevOutL = 0;
  let prevInR = 0;
  let prevOutR = 0;

  for (let i = 0; i < buf.length; i++) {
    const inL = buf.left[i]!;
    const inR = buf.right[i]!;
    const outL = alpha * (prevOutL + inL - prevInL);
    const outR = alpha * (prevOutR + inR - prevInR);
    left[i] = outL;
    right[i] = outR;
    prevInL = inL;
    prevOutL = outL;
    prevInR = inR;
    prevOutR = outR;
  }

  return { ...buf, left, right };
}

export interface LoudnessMetrics {
  peakLinear: number;
  peakDbfs: number;
  rmsDbfs: number;
  clippedSamples: number;
}

/**
 * Measures integrated stereo RMS/dBFS loudness, true peak, and clipping count.
 */
export function measureLoudness(buf: AudioBufferPCM): LoudnessMetrics {
  let sumSq = 0;
  let peak = 0;
  let clipped = 0;
  for (let i = 0; i < buf.length; i++) {
    const l = buf.left[i]!;
    const r = buf.right[i]!;
    sumSq += l * l + r * r;
    const al = Math.abs(l);
    const ar = Math.abs(r);
    if (al > peak) peak = al;
    if (ar > peak) peak = ar;
    if (al >= 0.999) clipped++;
    if (ar >= 0.999) clipped++;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, buf.length * 2));
  const peakDbfs = peak > 1e-6 ? 20 * Math.log10(peak) : -120;
  const rmsDbfs = rms > 1e-6 ? 20 * Math.log10(rms) : -120;
  return {
    peakLinear: Number(peak.toFixed(4)),
    peakDbfs: Number(peakDbfs.toFixed(2)),
    rmsDbfs: Number(rmsDbfs.toFixed(2)),
    clippedSamples: clipped
  };
}
