import type { VideoFitMode, VideoLayerIR } from "@omega/html6-ir";

export interface ActiveVideoRenderItem {
  video: VideoLayerIR;
  mediaTimeSeconds: number;
  progress: number;
  elapsedSeconds: number;
  durationSeconds: number;
}

export interface VideoDrawRect {
  dx: number;
  dy: number;
  dw: number;
  dh: number;
}

export function parseHexRgb(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, "");
  if (clean.length === 3) {
    const r = parseInt(clean[0]! + clean[0]!, 16);
    const g = parseInt(clean[1]! + clean[1]!, 16);
    const b = parseInt(clean[2]! + clean[2]!, 16);
    return [Number.isFinite(r) ? r : 0, Number.isFinite(g) ? g : 255, Number.isFinite(b) ? b : 0];
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return [Number.isFinite(r) ? r : 0, Number.isFinite(g) ? g : 255, Number.isFinite(b) ? b : 0];
  }
  return [0, 255, 0];
}

function rgbToCbCr(r: number, g: number, b: number): [number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const cb = -0.168736 * rn - 0.331264 * gn + 0.5 * bn;
  const cr = 0.5 * rn - 0.418688 * gn - 0.081312 * bn;
  return [cb, cr];
}

/**
 * Deterministic YCbCr chroma-key removal + edge feathering + spill suppression for
 * green-screen or blue-screen character footage compositing inside `<h6-video>`.
 */
export function applyChromaKeyToImageData(
  rgba: Uint8ClampedArray,
  keyHex: string,
  similarity = 0.34,
  smoothness = 0.12,
  spill = 0.35
): void {
  const [kr, kg, kb] = parseHexRgb(keyHex);
  const [kCb, kCr] = rgbToCbCr(kr, kg, kb);
  const sim = Math.max(0.01, Math.min(1, similarity));
  const smooth = Math.max(0.005, Math.min(1, smoothness));
  const spillAmt = Math.max(0, Math.min(1, spill));
  const isGreenKey = kg >= kr && kg >= kb;
  const isBlueKey = !isGreenKey && kb >= kr;

  for (let i = 0; i < rgba.length; i += 4) {
    const a0 = rgba[i + 3]!;
    if (a0 === 0) continue;
    const r = rgba[i]!;
    const g = rgba[i + 1]!;
    const b = rgba[i + 2]!;
    const [cb, cr] = rgbToCbCr(r, g, b);
    const dist = Math.hypot(cb - kCb, cr - kCr);

    let mask = 1;
    if (dist <= sim) {
      mask = 0;
    } else if (dist < sim + smooth) {
      const t = (dist - sim) / smooth;
      mask = t * t * (3 - 2 * t); // smoothstep feathering
    }

    rgba[i + 3] = Math.round(a0 * mask);

    // Suppress green/blue screen edge spill on semi-transparent and foreground border pixels
    if (mask > 0 && spillAmt > 0 && dist < sim + smooth * 2.5) {
      const edgeWeight = (1 - Math.min(1, Math.max(0, (dist - sim) / (smooth * 2.5)))) * spillAmt;
      if (isGreenKey) {
        const limit = (r + b) * 0.5;
        if (g > limit) {
          rgba[i + 1] = Math.round(g - (g - limit) * edgeWeight);
        }
      } else if (isBlueKey) {
        const limit = (r + g) * 0.5;
        if (b > limit) {
          rgba[i + 2] = Math.round(b - (b - limit) * edgeWeight);
        }
      }
    }
  }
}

export function computeVideoDrawRect(
  srcWidth: number,
  srcHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  fit: VideoFitMode,
  xNorm: number,
  yNorm: number,
  scale: number
): VideoDrawRect {
  const sw = Math.max(1, srcWidth);
  const sh = Math.max(1, srcHeight);
  const s = Math.max(0.01, scale);
  let baseW = canvasWidth;
  let baseH = canvasHeight;

  if (fit === "contain") {
    const ratio = Math.min(canvasWidth / sw, canvasHeight / sh);
    baseW = sw * ratio;
    baseH = sh * ratio;
  } else if (fit === "cover") {
    const ratio = Math.max(canvasWidth / sw, canvasHeight / sh);
    baseW = sw * ratio;
    baseH = sh * ratio;
  }

  const dw = baseW * s;
  const dh = baseH * s;
  const dx = canvasWidth * xNorm - dw / 2;
  const dy = canvasHeight * yNorm - dh / 2;
  return { dx, dy, dw, dh };
}

interface ManagedVideoEntry {
  el: HTMLVideoElement;
  objectUrl?: string;
  duration: number;
  ready: boolean;
}

/**
 * Manages browser/headless-Chrome `HTMLVideoElement` instances for `<h6-video>` layers
 * with deterministic frame-exact seeking, alpha WebM pass-through, and offscreen chroma-keying.
 */
export class VideoLayerSurfaceManager {
  private readonly videos = new Map<string, ManagedVideoEntry>();
  private keyCanvas: HTMLCanvasElement | undefined;
  private keyCtx: CanvasRenderingContext2D | undefined;

  async loadVideo(src: string, bytes?: Uint8Array, mimeType?: string): Promise<void> {
    if (typeof document === "undefined" || this.videos.has(src)) return;

    const el = document.createElement("video");
    el.muted = true;
    el.playsInline = true;
    el.preload = "auto";
    el.crossOrigin = "anonymous";

    let objectUrl: string | undefined;
    if (bytes) {
      const inferredMime =
        mimeType ??
        (src.toLowerCase().endsWith(".mp4")
          ? "video/mp4"
          : src.toLowerCase().endsWith(".mov")
            ? "video/quicktime"
            : "video/webm");
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      objectUrl = URL.createObjectURL(new Blob([copy], { type: inferredMime }));
      el.src = objectUrl;
    } else {
      el.src = src;
    }

    await new Promise<void>((resolve) => {
      const finish = () => {
        el.removeEventListener("loadeddata", finish);
        el.removeEventListener("error", finish);
        resolve();
      };
      if (el.readyState >= 2) {
        resolve();
        return;
      }
      el.addEventListener("loadeddata", finish, { once: true });
      el.addEventListener("error", finish, { once: true });
      el.load();
      setTimeout(finish, 4000);
    });

    this.videos.set(src, {
      el,
      ...(objectUrl ? { objectUrl } : {}),
      duration: Number.isFinite(el.duration) && el.duration > 0 ? el.duration : 0,
      ready: el.readyState >= 2
    });
  }

  private async seekVideo(entry: ManagedVideoEntry, targetSec: number, loop: boolean): Promise<void> {
    const el = entry.el;
    if (!entry.ready && el.readyState < 2) return;
    let t = Math.max(0, targetSec);
    if (entry.duration > 0) {
      t = loop ? t % entry.duration : Math.min(Math.max(0, entry.duration - 0.004), t);
    }
    if (Math.abs(el.currentTime - t) < 0.002 && el.readyState >= 2) {
      return;
    }
    await new Promise<void>((resolve) => {
      const onSeeked = () => {
        el.removeEventListener("seeked", onSeeked);
        resolve();
      };
      el.addEventListener("seeked", onSeeked, { once: true });
      try {
        el.currentTime = t;
      } catch {
        el.removeEventListener("seeked", onSeeked);
        resolve();
        return;
      }
      setTimeout(() => {
        el.removeEventListener("seeked", onSeeked);
        resolve();
      }, 1500);
    });
  }

  async drawVideosForLayer(
    ctx: CanvasRenderingContext2D,
    items: readonly ActiveVideoRenderItem[],
    layer: VideoLayerIR["layer"],
    canvasWidth: number,
    canvasHeight: number
  ): Promise<void> {
    const matching = items.filter((it) => it.video.layer === layer);
    if (matching.length === 0) return;

    for (const item of matching) {
      const entry = this.videos.get(item.video.src);
      if (!entry || entry.el.videoWidth === 0 || entry.el.videoHeight === 0) continue;

      await this.seekVideo(entry, item.mediaTimeSeconds, item.video.loop);

      const rect = computeVideoDrawRect(
        entry.el.videoWidth,
        entry.el.videoHeight,
        canvasWidth,
        canvasHeight,
        item.video.fit,
        item.video.x,
        item.video.y,
        item.video.scale
      );

      ctx.save();
      ctx.globalAlpha = Math.max(0, Math.min(1, item.video.opacity));

      if (item.video.chromaKey) {
        const kw = Math.max(1, Math.round(rect.dw));
        const kh = Math.max(1, Math.round(rect.dh));
        if (!this.keyCanvas) {
          this.keyCanvas = document.createElement("canvas");
          this.keyCtx = this.keyCanvas.getContext("2d", { willReadFrequently: true }) ?? undefined;
        }
        if (this.keyCanvas && this.keyCtx) {
          if (this.keyCanvas.width !== kw || this.keyCanvas.height !== kh) {
            this.keyCanvas.width = kw;
            this.keyCanvas.height = kh;
          }
          this.keyCtx.clearRect(0, 0, kw, kh);
          this.keyCtx.drawImage(entry.el, 0, 0, kw, kh);
          const imgData = this.keyCtx.getImageData(0, 0, kw, kh);
          applyChromaKeyToImageData(
            imgData.data,
            item.video.chromaKey,
            item.video.chromaSimilarity ?? 0.34,
            item.video.chromaSmoothness ?? 0.12,
            item.video.chromaSpill ?? 0.35
          );
          this.keyCtx.putImageData(imgData, 0, 0);
          ctx.drawImage(this.keyCanvas, rect.dx, rect.dy, rect.dw, rect.dh);
        }
      } else {
        ctx.drawImage(entry.el, rect.dx, rect.dy, rect.dw, rect.dh);
      }

      ctx.restore();
    }
  }

  dispose(): void {
    for (const entry of this.videos.values()) {
      entry.el.pause();
      entry.el.removeAttribute("src");
      entry.el.load();
      if (entry.objectUrl) {
        URL.revokeObjectURL(entry.objectUrl);
      }
    }
    this.videos.clear();
    this.keyCanvas = undefined;
    this.keyCtx = undefined;
  }
}
