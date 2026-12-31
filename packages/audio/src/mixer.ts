import { framesToAudioSamples, type AudioBus, type SceneIR } from "@omega/html6-ir";
import { decodeWav, encodeWavPCM16, MASTER_SAMPLE_RATE, resamplePCM, type AudioBufferPCM } from "./wav.js";
import { applyHighPassFilter, measureLoudness, type LoudnessMetrics } from "./dsp.js";

export interface AudioBusGains {
  dialogue: number; // dB
  music: number;
  effects: number;
  ambience: number;
}

export interface OfflineMixOptions {
  sampleRate?: number;
  busGains?: Partial<AudioBusGains>;
  duckMusicUnderDialogueDb?: number;
  dialogueHighPassHz?: number;
  loadAudioBytes: (uri: string) => Promise<Uint8Array | undefined>;
}

export interface OfflineMixResult {
  pcm: AudioBufferPCM;
  wavBytes: Uint8Array;
  durationSeconds: number;
  peakAmplitude: number;
  loudness: LoudnessMetrics;
  missingAssets: string[];
}

function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

/**
 * Offline 48 kHz master timeline audio mixer.
 * Aligns every dialogue, music, effects, and ambience clip to exact integer
 * frame timestamps with separate bus gains, fades, stereo panning, dialogue ducking,
 * and soft-clipping limiting. Never relies on browser realtime AudioContext clocks.
 */
export async function mixFilmAudioOffline(ir: SceneIR, options: OfflineMixOptions): Promise<OfflineMixResult> {
  const sampleRate = options.sampleRate ?? MASTER_SAMPLE_RATE;
  const totalSamples = Math.max(1, framesToAudioSamples(ir.film.totalFrames, ir.film.fps, sampleRate));

  const buses: Record<AudioBus, { left: Float32Array; right: Float32Array }> = {
    dialogue: { left: new Float32Array(totalSamples), right: new Float32Array(totalSamples) },
    music: { left: new Float32Array(totalSamples), right: new Float32Array(totalSamples) },
    effects: { left: new Float32Array(totalSamples), right: new Float32Array(totalSamples) },
    ambience: { left: new Float32Array(totalSamples), right: new Float32Array(totalSamples) }
  };

  const dialogueActiveMask = new Uint8Array(totalSamples);
  const decodedCache = new Map<string, AudioBufferPCM>();
  const missingAssets: string[] = [];

  const loadDecoded = async (uri: string): Promise<AudioBufferPCM | undefined> => {
    if (decodedCache.has(uri)) return decodedCache.get(uri);
    const bytes = await options.loadAudioBytes(uri);
    if (!bytes) {
      if (!missingAssets.includes(uri)) missingAssets.push(uri);
      return undefined;
    }
    const decoded = resamplePCM(decodeWav(bytes), sampleRate);
    decodedCache.set(uri, decoded);
    return decoded;
  };

  const mixClipIntoBus = (
    bus: AudioBus,
    srcPcm: AudioBufferPCM,
    startSample: number,
    endSample: number,
    gainDb: number,
    fadeInSamples: number,
    fadeOutSamples: number,
    loop: boolean,
    pan: number,
    markDialogue: boolean
  ) => {
    const clampedStart = Math.max(0, startSample);
    const clampedEnd = Math.min(totalSamples, endSample);
    const span = clampedEnd - clampedStart;
    if (span <= 0 || srcPcm.length === 0) return;

    const gain = dbToLinear(gainDb);
    // Constant-power stereo pan law
    const panAngle = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4;
    const gainL = Math.cos(panAngle) * gain;
    const gainR = Math.sin(panAngle) * gain;

    const busL = buses[bus].left;
    const busR = buses[bus].right;

    for (let i = 0; i < span; i++) {
      const dstIdx = clampedStart + i;
      const srcIdx = loop ? i % srcPcm.length : i;
      if (srcIdx >= srcPcm.length) break;

      let env = 1;
      if (fadeInSamples > 0 && i < fadeInSamples) {
        env = Math.min(env, i / fadeInSamples);
      }
      if (fadeOutSamples > 0 && span - i <= fadeOutSamples) {
        env = Math.min(env, Math.max(0, (span - i) / fadeOutSamples));
      }

      busL[dstIdx] = busL[dstIdx]! + srcPcm.left[srcIdx]! * gainL * env;
      busR[dstIdx] = busR[dstIdx]! + srcPcm.right[srcIdx]! * gainR * env;
      if (markDialogue) {
        dialogueActiveMask[dstIdx] = 1;
      }
    }
  };

  for (const scene of ir.scenes) {
    for (const dlg of scene.timeline.dialogues) {
      let pcm = await loadDecoded(dlg.src);
      if (!pcm) continue;
      if (options.dialogueHighPassHz && options.dialogueHighPassHz > 0) {
        pcm = applyHighPassFilter(pcm, options.dialogueHighPassHz);
      }
      const s = framesToAudioSamples(scene.startFrame + dlg.startFrame, ir.film.fps, sampleRate);
      const e = framesToAudioSamples(scene.startFrame + dlg.endFrame, ir.film.fps, sampleRate);
      const fadeSamples = Math.round(0.02 * sampleRate);
      mixClipIntoBus("dialogue", pcm, s, e, dlg.gainDb, fadeSamples, fadeSamples, false, 0, true);
    }

    for (const clip of scene.timeline.audio) {
      const pcm = await loadDecoded(clip.src);
      if (!pcm) continue;
      const s = framesToAudioSamples(scene.startFrame + clip.startFrame, ir.film.fps, sampleRate);
      const e = framesToAudioSamples(scene.startFrame + clip.endFrame, ir.film.fps, sampleRate);
      const fi = framesToAudioSamples(clip.fadeInFrames, ir.film.fps, sampleRate);
      const fo = framesToAudioSamples(clip.fadeOutFrames, ir.film.fps, sampleRate);
      mixClipIntoBus(clip.bus, pcm, s, e, clip.gainDb, fi, fo, clip.loop, clip.pan, false);
    }
  }

  const busGains: AudioBusGains = {
    dialogue: options.busGains?.dialogue ?? 0,
    music: options.busGains?.music ?? -2,
    effects: options.busGains?.effects ?? 0,
    ambience: options.busGains?.ambience ?? -4
  };

  const duckLinear = dbToLinear(options.duckMusicUnderDialogueDb ?? -6);
  const gDlg = dbToLinear(busGains.dialogue);
  const gMus = dbToLinear(busGains.music);
  const gFx = dbToLinear(busGains.effects);
  const gAmb = dbToLinear(busGains.ambience);

  const masterL = new Float32Array(totalSamples);
  const masterR = new Float32Array(totalSamples);
  let duckEnv = 1;
  let peakAmplitude = 0;

  for (let i = 0; i < totalSamples; i++) {
    const targetDuck = dialogueActiveMask[i] ? duckLinear : 1;
    duckEnv += (targetDuck - duckEnv) * 0.002;

    const rawL =
      buses.dialogue.left[i]! * gDlg +
      buses.music.left[i]! * gMus * duckEnv +
      buses.effects.left[i]! * gFx +
      buses.ambience.left[i]! * gAmb;
    const rawR =
      buses.dialogue.right[i]! * gDlg +
      buses.music.right[i]! * gMus * duckEnv +
      buses.effects.right[i]! * gFx +
      buses.ambience.right[i]! * gAmb;

    const l = Math.abs(rawL) > 0.9 ? Math.tanh(rawL) : rawL;
    const r = Math.abs(rawR) > 0.9 ? Math.tanh(rawR) : rawR;
    masterL[i] = l;
    masterR[i] = r;
    peakAmplitude = Math.max(peakAmplitude, Math.abs(l), Math.abs(r));
  }

  const pcm: AudioBufferPCM = {
    sampleRate,
    channels: 2,
    length: totalSamples,
    left: masterL,
    right: masterR
  };

  return {
    pcm,
    wavBytes: encodeWavPCM16(pcm),
    durationSeconds: totalSamples / sampleRate,
    peakAmplitude,
    loudness: measureLoudness(pcm),
    missingAssets
  };
}
