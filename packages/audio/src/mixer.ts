import { framesToAudioSamples, type AudioBus, type SceneIR, type Vec3 } from "@omega/html6-ir";
import { evaluateFrame } from "@omega/html6-timeline";
import { decodeWav, encodeWavPCM16, MASTER_SAMPLE_RATE, resamplePCM, type AudioBufferPCM } from "./wav.js";
import {
  applyHighPassFilter,
  computeSpatialAudioParams,
  measureLoudness,
  type LoudnessMetrics
} from "./dsp.js";

export interface AudioBusGains {
  dialogue: number; // dB
  music: number;
  effects: number;
  ambience: number;
}

export interface OfflineMixOptions {
  sampleRate?: number;
  /** Optional sub-range start frame (inclusive, default 0) for sliced exports. */
  startFrame?: number;
  /** Optional sub-range end frame (exclusive, default ir.film.totalFrames) for sliced exports. */
  endFrame?: number;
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
 * Approximates active camera position & lookAt at a given global frame for 3D spatial audio.
 */
function resolveListenerPose(ir: SceneIR, globalFrame: number): { camPos: Vec3; lookAt: Vec3; objectPositions: Record<string, Vec3> } {
  const state = evaluateFrame(ir, globalFrame);
  const objectPositions: Record<string, Vec3> = {};
  for (const [id, obj] of Object.entries(state.objects)) {
    objectPositions[id] = obj.transform.position;
  }
  const scene = ir.scenes.find((s) => s.id === state.sceneId);
  const camId = state.activeShot?.shot.camera ?? scene?.cameras[0]?.id;
  const cam = scene?.cameras.find((c) => c.id === camId);
  const targetPos = cam?.target ? objectPositions[cam.target] : undefined;
  const lookAt: Vec3 = cam?.lookAt ?? targetPos ?? [0, 1.2, 0];
  const camPos: Vec3 = cam?.position ?? [lookAt[0], lookAt[1] + 0.3, lookAt[2] + 4.2];
  return { camPos, lookAt, objectPositions };
}

/**
 * Offline 48 kHz master timeline audio mixer.
 * - Supports exact sub-range `[startFrame, endFrame)` slicing
 * - Wires 3D spatial audio panning & distance attenuation (`spatial="true"`)
 * - Applies dialogue high-pass filtering, music ducking under dialogue, bus gains, and soft limiting
 */
export async function mixFilmAudioOffline(ir: SceneIR, options: OfflineMixOptions): Promise<OfflineMixResult> {
  const sampleRate = options.sampleRate ?? MASTER_SAMPLE_RATE;
  const sliceStartFrame = Math.max(0, options.startFrame ?? 0);
  const sliceEndFrame = Math.min(ir.film.totalFrames, options.endFrame ?? ir.film.totalFrames);
  const sliceFrames = Math.max(0, sliceEndFrame - sliceStartFrame);
  const sliceOffsetSamples = framesToAudioSamples(sliceStartFrame, ir.film.fps, sampleRate);
  const totalSamples = Math.max(1, framesToAudioSamples(sliceFrames, ir.film.fps, sampleRate));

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
    globalStartSample: number,
    globalEndSample: number,
    gainDb: number,
    fadeInSamples: number,
    fadeOutSamples: number,
    loop: boolean,
    pan: number,
    markDialogue: boolean
  ) => {
    const localStart = globalStartSample - sliceOffsetSamples;
    const localEnd = globalEndSample - sliceOffsetSamples;
    const clampedStart = Math.max(0, localStart);
    const clampedEnd = Math.min(totalSamples, localEnd);
    const clipFullSpan = Math.max(1, globalEndSample - globalStartSample);
    if (clampedEnd <= clampedStart || srcPcm.length === 0) return;

    const gain = dbToLinear(gainDb);
    const panAngle = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4;
    const gainL = Math.cos(panAngle) * gain;
    const gainR = Math.sin(panAngle) * gain;

    const busL = buses[bus].left;
    const busR = buses[bus].right;

    for (let dstIdx = clampedStart; dstIdx < clampedEnd; dstIdx++) {
      const clipOffset = dstIdx - localStart;
      const srcIdx = loop ? clipOffset % srcPcm.length : clipOffset;
      if (srcIdx < 0 || srcIdx >= srcPcm.length) continue;

      let env = 1;
      if (fadeInSamples > 0 && clipOffset < fadeInSamples) {
        env = Math.min(env, clipOffset / fadeInSamples);
      }
      const remaining = clipFullSpan - clipOffset;
      if (fadeOutSamples > 0 && remaining <= fadeOutSamples) {
        env = Math.min(env, Math.max(0, remaining / fadeOutSamples));
      }

      busL[dstIdx] = busL[dstIdx]! + srcPcm.left[srcIdx]! * gainL * env;
      busR[dstIdx] = busR[dstIdx]! + srcPcm.right[srcIdx]! * gainR * env;
      if (markDialogue) {
        dialogueActiveMask[dstIdx] = 1;
      }
    }
  };

  for (const scene of ir.scenes) {
    if (scene.endFrame <= sliceStartFrame || scene.startFrame >= sliceEndFrame) continue;

    for (const dlg of scene.timeline.dialogues) {
      let pcm = await loadDecoded(dlg.src);
      if (!pcm) continue;
      if (options.dialogueHighPassHz && options.dialogueHighPassHz > 0) {
        pcm = applyHighPassFilter(pcm, options.dialogueHighPassHz);
      }

      let pan = 0;
      let effectiveGainDb = dlg.gainDb;
      if (dlg.spatial) {
        const midFrame = scene.startFrame + Math.floor((dlg.startFrame + dlg.endFrame) / 2);
        const listener = resolveListenerPose(ir, midFrame);
        const actorPos = listener.objectPositions[dlg.actor];
        if (actorPos) {
          const sp = computeSpatialAudioParams(actorPos, listener.camPos, listener.lookAt);
          pan = sp.pan;
          effectiveGainDb += sp.attenuationDb;
        }
      }

      const s = framesToAudioSamples(scene.startFrame + dlg.startFrame, ir.film.fps, sampleRate);
      const e = framesToAudioSamples(scene.startFrame + dlg.endFrame, ir.film.fps, sampleRate);
      const fadeSamples = Math.round(0.02 * sampleRate);
      mixClipIntoBus("dialogue", pcm, s, e, effectiveGainDb, fadeSamples, fadeSamples, false, pan, true);
    }

    for (const clip of scene.timeline.audio) {
      const pcm = await loadDecoded(clip.src);
      if (!pcm) continue;

      let pan = clip.pan;
      let effectiveGainDb = clip.gainDb;
      if (clip.spatial && clip.sourceObjectId) {
        const midFrame = scene.startFrame + Math.floor((clip.startFrame + clip.endFrame) / 2);
        const listener = resolveListenerPose(ir, midFrame);
        const srcPos = listener.objectPositions[clip.sourceObjectId];
        if (srcPos) {
          const sp = computeSpatialAudioParams(srcPos, listener.camPos, listener.lookAt);
          pan = sp.pan;
          effectiveGainDb += sp.attenuationDb;
        }
      }

      const s = framesToAudioSamples(scene.startFrame + clip.startFrame, ir.film.fps, sampleRate);
      const e = framesToAudioSamples(scene.startFrame + clip.endFrame, ir.film.fps, sampleRate);
      const fi = framesToAudioSamples(clip.fadeInFrames, ir.film.fps, sampleRate);
      const fo = framesToAudioSamples(clip.fadeOutFrames, ir.film.fps, sampleRate);
      mixClipIntoBus(clip.bus, pcm, s, e, effectiveGainDb, fi, fo, clip.loop, pan, false);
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
