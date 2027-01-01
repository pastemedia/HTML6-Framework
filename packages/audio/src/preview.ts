import { frameToSeconds, type SceneIR } from "@omega/html6-ir";
import { mixFilmAudioOffline, type OfflineMixOptions } from "./mixer.js";

/**
 * Browser realtime Web Audio API preview player synchronized with FilmInstance
 * playback (`play`, `pause`, `seekFrame`). Pre-mixes the film's 48 kHz master
 * timeline into a single AudioBuffer so preview audio matches offline export.
 */
export class WebAudioPreviewPlayer {
  private ctx: AudioContext | undefined;
  private gainNode: GainNode | undefined;
  private sourceNode: AudioBufferSourceNode | undefined;
  private audioBuffer: AudioBuffer | undefined;
  private muted = false;
  private volume = 0.85;

  async prepare(ir: SceneIR, loadAudioBytes: OfflineMixOptions["loadAudioBytes"]): Promise<boolean> {
    if (typeof globalThis.AudioContext === "undefined") return false;
    const hasAudio = ir.scenes.some((s) => s.timeline.dialogues.length > 0 || s.timeline.audio.length > 0);
    if (!hasAudio) return false;

    const mixed = await mixFilmAudioOffline(ir, { loadAudioBytes, dialogueHighPassHz: 80 });
    const ctx = this.ctx ?? new globalThis.AudioContext({ sampleRate: mixed.pcm.sampleRate });
    this.ctx = ctx;

    const gain = this.gainNode ?? ctx.createGain();
    gain.gain.value = this.muted ? 0 : this.volume;
    gain.connect(ctx.destination);
    this.gainNode = gain;

    const buf = ctx.createBuffer(2, mixed.pcm.length, mixed.pcm.sampleRate);
    buf.copyToChannel(new Float32Array(mixed.pcm.left), 0);
    buf.copyToChannel(new Float32Array(mixed.pcm.right), 1);
    this.audioBuffer = buf;
    return true;
  }

  playFromFrame(frame: number, ir: SceneIR): void {
    if (!this.ctx || !this.audioBuffer || !this.gainNode) return;
    this.stop();
    if (this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    const offsetSec = Math.max(0, Math.min(this.audioBuffer.duration - 0.01, frameToSeconds(frame, ir.film.fps)));
    const src = this.ctx.createBufferSource();
    src.buffer = this.audioBuffer;
    src.connect(this.gainNode);
    src.start(0, offsetSec);
    this.sourceNode = src;
  }

  stop(): void {
    if (this.sourceNode) {
      try {
        this.sourceNode.stop();
      } catch {
        // already stopped
      }
      this.sourceNode.disconnect();
      this.sourceNode = undefined;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode) {
      this.gainNode.gain.value = muted ? 0 : this.volume;
    }
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    if (this.gainNode && !this.muted) {
      this.gainNode.gain.value = this.volume;
    }
  }

  dispose(): void {
    this.stop();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = undefined;
    }
    this.gainNode = undefined;
    this.audioBuffer = undefined;
  }
}
