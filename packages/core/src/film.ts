import {
  fpsToFloat,
  type Diagnostic,
  type SceneIR
} from "@omega/html6-ir";
import { compileHtml6, validateHtml6, type CompileOptions, type CompileResult } from "@omega/html6-compiler";
import { evaluateFrame, type EvaluatedFrameState } from "@omega/html6-timeline";
import { resolveTheme } from "@omega/html6-themes";
import { WebAudioPreviewPlayer } from "@omega/html6-audio";
import { AssetResolver, type LoadedAsset } from "@omega/html6-assets";
import type { FrameCaptureResult, RendererAdapter } from "@omega/html6-renderer-three";
import { createRenderer } from "./plugins.js";

export type FilmEventName = "ready" | "warning" | "error" | "frame" | "progress" | "cancelled";

export interface FilmEventMap {
  ready: { ir: SceneIR; totalFrames: number };
  warning: Diagnostic;
  error: Diagnostic | Error;
  frame: { frame: number; timeSeconds: number; state: EvaluatedFrameState };
  progress: { phase: string; current: number; total: number; fraction: number };
  cancelled: { phase: string };
}

export interface CreateFilmOptions extends CompileOptions {
  backend?: string;
  seed?: number;
  offline?: boolean;
  enableAudio?: boolean;
  canvas?: HTMLCanvasElement;
  assetResolver?: AssetResolver;
  renderer?: RendererAdapter;
  exportAdapter?: (options: ExportFilmOptions, ir: SceneIR) => Promise<{ outputPath?: string; bytes?: Uint8Array }>;
}

export interface RenderFramesOptions {
  start?: number;
  end?: number;
  format?: "rgba" | "png-data-url";
  signal?: AbortSignal;
  onFrame?: (capture: FrameCaptureResult) => void | Promise<void>;
}

export interface ExportFilmOptions {
  format: "mp4" | "webm" | "mov" | "png" | "aiv";
  output: string;
  start?: number;
  end?: number;
  transparent?: boolean;
  signal?: AbortSignal;
}

export class FilmInstance {
  readonly ir: SceneIR;
  readonly diagnostics: Diagnostic[];
  readonly compiledCss: string;

  private readonly listeners = new Map<FilmEventName, Set<(payload: unknown) => void>>();
  private renderer: RendererAdapter | undefined;
  private readonly assetResolver: AssetResolver | undefined;
  private readonly canvas: HTMLCanvasElement | undefined;
  private readonly exportAdapter: CreateFilmOptions["exportAdapter"];
  private readonly backend: string;
  private readonly enableAudio: boolean;
  private audioPlayer: WebAudioPreviewPlayer | undefined;

  private prepared = false;
  private playing = false;
  private disposed = false;
  private currentFrame = 0;
  private rafHandle: number | undefined;
  private playStartPerfMs = 0;
  private playStartFrame = 0;

  constructor(compiled: CompileResult, options: CreateFilmOptions = {}) {
    if (!compiled.ok || !compiled.ir) {
      const msg = compiled.diagnostics
        .filter((d) => d.severity === "error")
        .map((d) => `[${d.code}] ${d.message}`)
        .join("; ");
      throw new Error(`Failed to compile HTML6 film: ${msg}`);
    }
    this.ir = compiled.ir;
    this.diagnostics = compiled.diagnostics;
    this.compiledCss = compiled.compiledCss;
    this.backend = options.backend ?? "auto";
    this.enableAudio = options.enableAudio ?? false;
    this.canvas = options.canvas;
    this.assetResolver = options.assetResolver;
    this.renderer = options.renderer;
    this.exportAdapter = options.exportAdapter;
  }

  on<K extends FilmEventName>(event: K, handler: (payload: FilmEventMap[K]) => void): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler as (payload: unknown) => void);
    return () => this.off(event, handler);
  }

  off<K extends FilmEventName>(event: K, handler: (payload: FilmEventMap[K]) => void): void {
    this.listeners.get(event)?.delete(handler as (payload: unknown) => void);
  }

  private emit<K extends FilmEventName>(event: K, payload: FilmEventMap[K]): void {
    const set = this.listeners.get(event);
    if (!set) return;
    for (const fn of set) {
      fn(payload);
    }
  }

  get frame(): number {
    return this.currentFrame;
  }

  get totalFrames(): number {
    return this.ir.film.totalFrames;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  async prepare(signal?: AbortSignal): Promise<void> {
    if (this.disposed) throw new Error("FilmInstance has been disposed.");
    if (signal?.aborted) {
      this.emit("cancelled", { phase: "prepare" });
      throw new DOMException("Prepare cancelled", "AbortError");
    }

    for (const d of this.diagnostics) {
      if (d.severity === "warning") this.emit("warning", d);
    }

    if (typeof document !== "undefined" || this.renderer) {
      const adapter = this.renderer ?? createRenderer(this.backend);
      this.renderer = adapter;
      const theme = resolveTheme(this.ir.film.theme);
      await adapter.init({
        ...(this.canvas ? { canvas: this.canvas } : {}),
        width: this.ir.film.width,
        height: this.ir.film.height,
        quality: this.ir.film.quality,
        theme,
        ...(this.assetResolver ? { assetResolver: this.assetResolver } : {}),
        preserveDrawingBuffer: true,
        ...(this.ir.film.transparent ? { transparent: true } : {})
      });
      await adapter.loadScene(this.ir, signal);
    }

    if (this.enableAudio && this.assetResolver && typeof globalThis.AudioContext !== "undefined") {
      try {
        const player = new WebAudioPreviewPlayer();
        const resolver = this.assetResolver;
        const ok = await player.prepare(this.ir, async (uri) => {
          try {
            return (await resolver.resolve(uri)).bytes;
          } catch {
            return undefined;
          }
        });
        if (ok) this.audioPlayer = player;
      } catch {
        // AudioContext may be blocked until user gesture; fail silently
      }
    }

    this.prepared = true;
    this.emit("ready", { ir: this.ir, totalFrames: this.ir.film.totalFrames });
  }

  setTheme(themeId: string): void {
    const theme = resolveTheme(themeId);
    this.ir.film.theme = theme.id;
    this.renderer?.setTheme(theme);
  }

  setAovMode(mode: "beauty" | "depth" | "normals" | "objectId" | "motion" | "alpha"): void {
    this.renderer?.setAovMode?.(mode);
  }

  setGuides(mode: "none" | "thirds" | "safe"): void {
    this.renderer?.setGuides?.(mode);
  }

  setTileViewport(tile: { fullWidth: number; fullHeight: number; x: number; y: number; width: number; height: number } | undefined): void {
    this.renderer?.setTileViewport?.(tile);
  }

  setMuted(muted: boolean): void {
    this.audioPlayer?.setMuted(muted);
  }

  setVolume(vol: number): void {
    this.audioPlayer?.setVolume(vol);
  }

  capabilities() {
    return this.renderer?.capabilities();
  }

  getAllocatedResourceCount() {
    return this.renderer?.getAllocatedResourceCount() ?? { geometries: 0, materials: 0, textures: 0 };
  }

  evaluate(frame: number): EvaluatedFrameState {
    return evaluateFrame(this.ir, frame);
  }

  async seekFrame(frame: number): Promise<EvaluatedFrameState> {
    if (this.disposed) throw new Error("FilmInstance has been disposed.");
    const clamped = Math.max(0, Math.min(Math.max(0, this.ir.film.totalFrames - 1), Math.trunc(frame)));
    this.currentFrame = clamped;
    const state = evaluateFrame(this.ir, clamped);
    if (this.renderer && this.prepared) {
      await this.renderer.renderFrame(state, this.ir);
    }
    this.emit("frame", { frame: clamped, timeSeconds: state.timeSeconds, state });
    return state;
  }

  async renderFrame(frame: number, format: "rgba" | "png-data-url" = "png-data-url"): Promise<FrameCaptureResult> {
    await this.seekFrame(frame);
    if (!this.renderer) {
      throw new Error("No renderer available in this environment to capture pixels.");
    }
    return this.renderer.captureFrame(format);
  }

  async renderFrames(options: RenderFramesOptions = {}): Promise<FrameCaptureResult[]> {
    const start = Math.max(0, options.start ?? 0);
    const end = Math.min(this.ir.film.totalFrames, options.end ?? this.ir.film.totalFrames);
    const total = Math.max(0, end - start);
    const results: FrameCaptureResult[] = [];

    for (let f = start; f < end; f++) {
      if (options.signal?.aborted) {
        this.emit("cancelled", { phase: "renderFrames" });
        throw new DOMException("Render frames cancelled", "AbortError");
      }
      const capture = await this.renderFrame(f, options.format ?? "png-data-url");
      if (options.onFrame) {
        await options.onFrame(capture);
      } else {
        results.push(capture);
      }
      const done = f - start + 1;
      this.emit("progress", {
        phase: "renderFrames",
        current: done,
        total,
        fraction: total > 0 ? done / total : 1
      });
    }
    return results;
  }

  play(): void {
    if (this.disposed || this.playing) return;
    this.playing = true;
    this.playStartPerfMs = typeof performance !== "undefined" ? performance.now() : Date.now();
    this.playStartFrame = this.currentFrame;
    this.audioPlayer?.playFromFrame(this.currentFrame, this.ir);
    const fpsFloat = fpsToFloat(this.ir.film.fps);

    const step = () => {
      if (!this.playing || this.disposed) return;
      const now = typeof performance !== "undefined" ? performance.now() : Date.now();
      const elapsedSec = (now - this.playStartPerfMs) / 1000;
      const nextFrame = this.playStartFrame + Math.floor(elapsedSec * fpsFloat);
      if (nextFrame >= this.ir.film.totalFrames) {
        void this.seekFrame(Math.max(0, this.ir.film.totalFrames - 1));
        this.pause();
        return;
      }
      if (nextFrame !== this.currentFrame) {
        void this.seekFrame(nextFrame);
      }
      if (typeof requestAnimationFrame !== "undefined") {
        this.rafHandle = requestAnimationFrame(step);
      }
    };

    if (typeof requestAnimationFrame !== "undefined") {
      this.rafHandle = requestAnimationFrame(step);
    }
  }

  pause(): void {
    this.playing = false;
    this.audioPlayer?.stop();
    if (this.rafHandle !== undefined && typeof cancelAnimationFrame !== "undefined") {
      cancelAnimationFrame(this.rafHandle);
      this.rafHandle = undefined;
    }
  }

  async export(options: ExportFilmOptions): Promise<{ outputPath?: string; bytes?: Uint8Array }> {
    if (options.signal?.aborted) {
      this.emit("cancelled", { phase: "export" });
      throw new DOMException("Export cancelled", "AbortError");
    }
    if (!this.exportAdapter) {
      throw new Error(
        "File export requires a desktop/CLI exporter adapter (@omega/html6-exporter) or custom exportAdapter."
      );
    }
    return this.exportAdapter(options, this.ir);
  }

  dispose(): void {
    this.pause();
    this.audioPlayer?.dispose();
    this.audioPlayer = undefined;
    this.renderer?.dispose();
    this.renderer = undefined;
    this.listeners.clear();
    this.disposed = true;
  }
}

export async function createFilm(
  source: string | Element,
  options: CreateFilmOptions = {}
): Promise<FilmInstance> {
  const compileOpts: CompileOptions = {
    ...options,
    ...(options.seed !== undefined ? { seedOverride: options.seed } : {})
  };
  const compiled = compileHtml6(source, compileOpts);
  return new FilmInstance(compiled, options);
}

export function validate(source: string | Element, options?: CompileOptions): { ok: boolean; diagnostics: Diagnostic[] } {
  return validateHtml6(source, options);
}

export function compile(source: string | Element, options?: CompileOptions): CompileResult {
  return compileHtml6(source, options);
}

export async function loadAsset(resolver: AssetResolver, uri: string): Promise<LoadedAsset> {
  return resolver.resolve(uri);
}
