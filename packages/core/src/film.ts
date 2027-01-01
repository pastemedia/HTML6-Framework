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

  private scrollCleanup: (() => void) | undefined;

  /**
   * Binds film timeline playback deterministically to page or container scroll progress [0..1]
   * so any HTML6 film runs as an interactive 3D scroll-driven website (Landing.love style).
   * Returns an unbind function and also cleans up automatically on dispose().
   */
  bindScroll(options: ScrollBindOptions = {}): () => void {
    this.scrollCleanup?.();
    if (typeof window === "undefined") {
      return () => {};
    }
    this.pause();

    const target = options.container ?? window;
    const smoothing = Math.max(0, Math.min(0.92, options.smoothing ?? 0));
    const totalFrames = Math.max(1, this.ir.film.totalFrames);
    let targetFrame = this.currentFrame;
    let smoothedFrame = this.currentFrame;
    let rafId: number | undefined;
    let active = true;

    const readProgressAndFrame = () => {
      let scrollY = 0;
      let startPx = options.startPx ?? 0;
      let endPx = options.endPx;

      if (options.triggerElement) {
        const rect = options.triggerElement.getBoundingClientRect();
        const scrollable = Math.max(1, options.triggerElement.offsetHeight - window.innerHeight);
        scrollY = -rect.top;
        startPx = options.startPx ?? 0;
        endPx = options.endPx ?? scrollable;
      } else if (target === window) {
        scrollY = window.scrollY || document.documentElement.scrollTop || 0;
        const maxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
        endPx = options.endPx ?? maxScroll;
      } else {
        const el = target as HTMLElement;
        scrollY = el.scrollTop;
        const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
        endPx = options.endPx ?? maxScroll;
      }

      const computed = computeScrollFrame(scrollY, startPx, endPx ?? 1, totalFrames);
      targetFrame = computed.frame;
      return computed;
    };

    const tick = () => {
      rafId = undefined;
      if (!active || this.disposed) return;
      if (smoothing > 0.001) {
        smoothedFrame += (targetFrame - smoothedFrame) * (1 - smoothing);
        const rounded = Math.round(smoothedFrame);
        if (rounded !== this.currentFrame) {
          void this.seekFrame(rounded);
        }
        options.onProgress?.(
          totalFrames <= 1 ? 0 : Math.max(0, Math.min(1, smoothedFrame / (totalFrames - 1))),
          rounded
        );
        if (Math.abs(targetFrame - smoothedFrame) > 0.08 && typeof requestAnimationFrame !== "undefined") {
          rafId = requestAnimationFrame(tick);
        }
      } else {
        smoothedFrame = targetFrame;
        if (targetFrame !== this.currentFrame) {
          void this.seekFrame(targetFrame);
        }
        options.onProgress?.(
          totalFrames <= 1 ? 0 : targetFrame / (totalFrames - 1),
          targetFrame
        );
      }
    };

    const onScroll = () => {
      if (!active || this.disposed) return;
      readProgressAndFrame();
      if (rafId === undefined && typeof requestAnimationFrame !== "undefined") {
        rafId = requestAnimationFrame(tick);
      }
    };

    target.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll, { passive: true });

    // Initial sync at current scroll position
    const init = readProgressAndFrame();
    smoothedFrame = init.frame;
    void this.seekFrame(init.frame);
    options.onProgress?.(init.progress, init.frame);

    const cleanup = () => {
      active = false;
      target.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (rafId !== undefined && typeof cancelAnimationFrame !== "undefined") {
        cancelAnimationFrame(rafId);
        rafId = undefined;
      }
      if (this.scrollCleanup === cleanup) {
        this.scrollCleanup = undefined;
      }
    };
    this.scrollCleanup = cleanup;
    return cleanup;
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
    this.scrollCleanup?.();
    this.pause();
    this.audioPlayer?.dispose();
    this.audioPlayer = undefined;
    this.renderer?.dispose();
    this.renderer = undefined;
    this.listeners.clear();
    this.disposed = true;
  }
}

export interface ScrollBindOptions {
  /** Scroll container (defaults to window). */
  container?: Window | HTMLElement;
  /** Optional tall trigger section whose vertical scroll progress drives the film. */
  triggerElement?: HTMLElement;
  /** Optional explicit start scroll offset in px (default 0). */
  startPx?: number;
  /** Optional explicit end scroll offset in px (defaults to max scrollable range). */
  endPx?: number;
  /** Optional inertial smoothing [0..0.92] (0 = exact 1:1 deterministic scrubbing). */
  smoothing?: number;
  /** Optional callback fired whenever scroll progress updates. */
  onProgress?: (progress: number, frame: number) => void;
}

/**
 * Pure deterministic scroll-to-frame mapper: maps scrollY within [startPx, endPx]
 * to normalized progress [0..1] and integer frame [0..totalFrames-1].
 */
export function computeScrollFrame(
  scrollY: number,
  startPx: number,
  endPx: number,
  totalFrames: number
): { progress: number; frame: number } {
  const span = Math.max(1, endPx - startPx);
  const progress = Math.max(0, Math.min(1, (scrollY - startPx) / span));
  const maxFrame = Math.max(0, Math.trunc(totalFrames) - 1);
  return {
    progress,
    frame: Math.round(progress * maxFrame)
  };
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
