import type { SceneIR, Vec3 } from "@omega/html6-ir";
import type { EvaluatedFrameState } from "@omega/html6-timeline";
import { solveCameraPose } from "@omega/html6-camera";
import {
  drawGraphicsToCanvas2D,
  drawOverlaysToCanvas2D,
  type CompositionGuideMode
} from "@omega/html6-compositor";
import type { ThemePack } from "@omega/html6-themes";
import type {
  AovRenderMode,
  FrameCaptureResult,
  RendererAdapter,
  RendererCapabilities,
  RendererInitOptions
} from "./contract.js";

/**
 * Zero-WebGL CPU Software Fallback Adapter (Spec §3 & §13).
 * Projects 3D camera + stage silhouettes using a deterministic painter's algorithm
 * onto a standard 2D Canvas so 2D/2.5D/previs films render even without GPU/WebGL2.
 */
export class Canvas2DSoftwareAdapter implements RendererAdapter {
  readonly id = "canvas2d-software";

  private canvas: HTMLCanvasElement | undefined;
  private ctx: CanvasRenderingContext2D | undefined;
  private theme: ThemePack | undefined;
  private assetResolver: RendererInitOptions["assetResolver"];
  private readonly loadedFontDataUris: Record<string, string> = {};
  private readonly loadedImageDataUris: Record<string, string> = {};
  private width = 1280;
  private height = 720;
  private currentFrame = 0;
  private transparent = false;
  private aovMode: AovRenderMode = "beauty";
  private guideMode: CompositionGuideMode = "none";

  capabilities(): RendererCapabilities {
    return {
      backend: "canvas2d",
      name: "HTML6 Canvas2D CPU Fallback Renderer",
      maxTextureSize: 4096,
      supportsFloatTextures: false,
      supportsShadows: true,
      supportsInstancing: false,
      supportedAovs: ["depth", "objectId", "alpha"],
      estimatedVramMB: 0
    };
  }

  async init(options: RendererInitOptions): Promise<void> {
    this.width = options.width;
    this.height = options.height;
    this.theme = options.theme;
    this.assetResolver = options.assetResolver;
    this.transparent = Boolean(options.transparent);
    const target = options.canvas ?? document.createElement("canvas");
    target.width = options.width;
    target.height = options.height;
    this.canvas = target;
    const ctx = target.getContext("2d");
    if (!ctx) throw new Error("Unable to acquire Canvas2D context.");
    this.ctx = ctx;
  }

  async loadScene(ir: SceneIR): Promise<void> {
    if (!this.assetResolver) return;
    const toBase64 = (bytes: Uint8Array): string => {
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      return btoa(bin);
    };
    const imgMime = (p: string): string => {
      const l = p.toLowerCase();
      if (l.endsWith(".jpg") || l.endsWith(".jpeg")) return "image/jpeg";
      if (l.endsWith(".webp")) return "image/webp";
      if (l.endsWith(".svg")) return "image/svg+xml";
      if (l.endsWith(".gif")) return "image/gif";
      if (l.endsWith(".avif")) return "image/avif";
      return "image/png";
    };
    for (const sceneIr of ir.scenes) {
      for (const gfx of sceneIr.graphics ?? []) {
        if (gfx.fontSrc && !gfx.fontSrc.startsWith("data:") && !this.loadedFontDataUris[gfx.fontSrc]) {
          try {
            const loaded = await this.assetResolver.resolve(gfx.fontSrc);
            const extPath = (loaded.entry?.path ?? loaded.uri).toLowerCase();
            const mime = extPath.endsWith(".ttf") ? "font/ttf" : extPath.endsWith(".otf") ? "font/otf" : "font/woff2";
            this.loadedFontDataUris[gfx.fontSrc] = `data:${mime};base64,${toBase64(loaded.bytes)}`;
          } catch {
            // Optional fallback
          }
        }
        for (const imgUri of gfx.imageAssets ?? []) {
          if (!imgUri || imgUri.startsWith("data:") || this.loadedImageDataUris[imgUri]) continue;
          try {
            const loaded = await this.assetResolver.resolve(imgUri);
            const extPath = loaded.entry?.path ?? loaded.uri;
            this.loadedImageDataUris[imgUri] = `data:${imgMime(extPath)};base64,${toBase64(loaded.bytes)}`;
          } catch {
            // Optional fallback
          }
        }
      }
    }
  }

  setTheme(theme: ThemePack): void {
    this.theme = theme;
  }

  setAovMode(mode: AovRenderMode): void {
    this.aovMode = mode;
  }

  setGuides(mode: CompositionGuideMode): void {
    this.guideMode = mode;
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    if (this.canvas) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
  }

  private projectPoint(
    p: Vec3,
    camPos: Vec3,
    camRight: Vec3,
    camUp: Vec3,
    camFwd: Vec3,
    focalPx: number
  ): { x: number; y: number; depth: number } | undefined {
    const dx = p[0] - camPos[0];
    const dy = p[1] - camPos[1];
    const dz = p[2] - camPos[2];
    const depth = dx * camFwd[0] + dy * camFwd[1] + dz * camFwd[2];
    if (depth <= 0.15) return undefined;
    const rx = dx * camRight[0] + dy * camRight[1] + dz * camRight[2];
    const ry = dx * camUp[0] + dy * camUp[1] + dz * camUp[2];
    return {
      x: this.width / 2 + (rx / depth) * focalPx,
      y: this.height / 2 - (ry / depth) * focalPx,
      depth
    };
  }

  async renderFrame(state: EvaluatedFrameState, ir: SceneIR): Promise<void> {
    if (!this.ctx || !this.theme) throw new Error("Canvas2DSoftwareAdapter not initialized.");
    const ctx = this.ctx;
    const theme = this.theme;
    this.currentFrame = state.frame;

    const sceneIr = ir.scenes.find((s) => s.id === state.sceneId);
    if (!sceneIr) return;

    const activeCamId = state.activeShot?.shot.camera ?? sceneIr.cameras[0]?.id;
    const camIr = sceneIr.cameras.find((c) => c.id === activeCamId) ?? {
      id: "default",
      focalLengthMm: 50,
      sensorWidthMm: 36,
      near: 0.1,
      far: 500,
      framing: "wide" as const,
      motion: "static" as const,
      styles: {}
    };

    const primaryTarget = camIr.target ? state.objects[camIr.target] : undefined;
    const secondaryTarget = camIr.secondaryTarget ? state.objects[camIr.secondaryTarget] : undefined;
    const flOverride = state.cameraOverrides[camIr.id]?.focalLengthMm;
    const flResolved = flOverride ?? state.activeShot?.shot.focalLengthMm;

    const pose = solveCameraPose({
      camera: camIr,
      aspect: this.width / this.height,
      progress: state.activeShot?.progress ?? 0,
      elapsedSeconds: state.activeShot?.elapsedSeconds ?? state.sceneLocalSeconds,
      seed: state.seed,
      ...(state.activeShot ? { motionOverride: state.activeShot.shot.motion } : {}),
      ...(state.activeShot?.shot.framing ? { framingOverride: state.activeShot.shot.framing } : {}),
      ...(flResolved !== undefined ? { focalLengthOverrideMm: flResolved } : {}),
      ...(primaryTarget ? { targetPosition: primaryTarget.transform.position } : {}),
      ...(secondaryTarget ? { secondaryPosition: secondaryTarget.transform.position } : {})
    });

    // Camera orthonormal basis
    const fx = pose.lookAt[0] - pose.position[0];
    const fy = pose.lookAt[1] - pose.position[1];
    const fz = pose.lookAt[2] - pose.position[2];
    const fLen = Math.max(1e-5, Math.hypot(fx, fy, fz));
    const fwd: Vec3 = [fx / fLen, fy / fLen, fz / fLen];
    // right = fwd × up(0,1,0)
    const rxRaw = -fwd[2];
    const rzRaw = fwd[0];
    const rLen = Math.max(1e-5, Math.hypot(rxRaw, rzRaw));
    const right: Vec3 = [rxRaw / rLen, 0, rzRaw / rLen];
    // up = right × fwd
    const up: Vec3 = [
      right[1] * fwd[2] - right[2] * fwd[1],
      right[2] * fwd[0] - right[0] * fwd[2],
      right[0] * fwd[1] - right[1] * fwd[0]
    ];

    const vfovRad = (pose.vfovDeg * Math.PI) / 180;
    const focalPx = (this.height / 2) / Math.tan(vfovRad / 2);

    const isTransparent = this.transparent || Boolean(ir.film.transparent);

    // Sky & ground / procedural backdrop fallback
    if (this.aovMode === "depth" || this.aovMode === "objectId" || this.aovMode === "alpha") {
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, this.width, this.height);
    } else if (isTransparent) {
      ctx.clearRect(0, 0, this.width, this.height);
    } else if (state.backdrop) {
      const bgGrad = ctx.createLinearGradient(0, 0, this.width, this.height);
      bgGrad.addColorStop(0, state.backdrop.color || "#0b1026");
      bgGrad.addColorStop(1, state.backdrop.accent || "#6366f1");
      ctx.fillStyle = bgGrad;
      ctx.fillRect(0, 0, this.width, this.height);
    } else {
      const horizonY = Math.round(this.height * (0.48 - fwd[1] * 0.6));
      const skyGrad = ctx.createLinearGradient(0, 0, 0, Math.max(1, horizonY));
      skyGrad.addColorStop(0, theme.palette.skyTop);
      skyGrad.addColorStop(1, theme.palette.skyBottom);
      ctx.fillStyle = skyGrad;
      ctx.fillRect(0, 0, this.width, Math.max(0, horizonY));

      ctx.fillStyle = theme.id === "monoline" ? "#ece7dc" : theme.id === "clay" ? "#bfb8ae" : "#4a6f3f";
      ctx.fillRect(0, Math.max(0, horizonY), this.width, this.height - Math.max(0, horizonY));
    }

    // Painter's algorithm: sort visible stage objects back-to-front by camera depth
    const drawables = Object.values(state.objects)
      .filter((o) => o.transform.visible && o.kind !== "world")
      .map((o) => {
        const foot = this.projectPoint(o.transform.position, pose.position, right, up, fwd, focalPx);
        const topPos: Vec3 = [o.transform.position[0], o.transform.position[1] + (o.kind === "actor" ? 1.7 : 0.8), o.transform.position[2]];
        const top = this.projectPoint(topPos, pose.position, right, up, fwd, focalPx);
        return { obj: o, foot, top };
      })
      .filter((d): d is { obj: typeof d.obj; foot: NonNullable<typeof d.foot>; top: NonNullable<typeof d.top> } =>
        Boolean(d.foot && d.top)
      )
      .sort((a, b) => b.foot.depth - a.foot.depth);

    for (let idx = 0; idx < drawables.length; idx++) {
      const { obj, foot, top } = drawables[idx]!;
      const h = Math.max(12, Math.abs(foot.y - top.y));
      const w = obj.kind === "actor" ? h * 0.34 : h * 0.9;

      ctx.save();
      ctx.globalAlpha = obj.opacity;

      if (this.aovMode === "depth") {
        const dNorm = Math.max(0, Math.min(255, Math.round((1 - Math.min(1, foot.depth / 25)) * 255)));
        ctx.fillStyle = `rgb(${dNorm},${dNorm},${dNorm})`;
        ctx.fillRect(foot.x - w / 2, top.y, w, h);
      } else if (this.aovMode === "objectId") {
        const hue = ((idx + 1) * 97) % 360;
        ctx.fillStyle = `hsl(${hue}, 85%, 55%)`;
        ctx.fillRect(foot.x - w / 2, top.y, w, h);
      } else if (this.aovMode === "alpha") {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(foot.x - w / 2, top.y, w, h);
      } else {
        // Contact shadow
        ctx.fillStyle = "rgba(0, 0, 0, 0.28)";
        ctx.beginPath();
        ctx.ellipse(foot.x, foot.y, w * 0.65, Math.max(4, w * 0.2), 0, 0, Math.PI * 2);
        ctx.fill();

        if (obj.kind === "actor") {
          const torsoColor = obj.id.includes("companion") ? "#2c9e7a" : "#3a73c7";
          ctx.fillStyle = theme.id === "clay" ? "#c9b9aa" : torsoColor;
          ctx.strokeStyle = theme.outline?.color ?? "#161b22";
          ctx.lineWidth = theme.outline?.enabled ? 2.5 : 1;
          // Body
          ctx.fillRect(foot.x - w * 0.45, top.y + h * 0.24, w * 0.9, h * 0.48);
          ctx.strokeRect(foot.x - w * 0.45, top.y + h * 0.24, w * 0.9, h * 0.48);
          // Legs
          ctx.fillStyle = "#2b2833";
          ctx.fillRect(foot.x - w * 0.36, top.y + h * 0.72, w * 0.28, h * 0.28);
          ctx.fillRect(foot.x + w * 0.08, top.y + h * 0.72, w * 0.28, h * 0.28);
          // Head
          ctx.fillStyle = theme.id === "clay" ? "#d5c6b8" : "#ebc29e";
          ctx.beginPath();
          ctx.arc(foot.x, top.y + h * 0.13, w * 0.36, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        } else {
          ctx.fillStyle = theme.id === "clay" ? "#c2b4a5" : "#a87042";
          ctx.fillRect(foot.x - w / 2, top.y, w, h);
        }
      }
      ctx.restore();
    }

    if (this.aovMode === "beauty") {
      const sharedOpts = {
        width: this.width,
        height: this.height,
        theme,
        subtitles: state.activeSubtitles,
        effects: state.activeEffects,
        sceneLocalFrame: state.sceneLocalFrame,
        fps: ir.film.fps.num / ir.film.fps.den,
        sceneSeed: state.seed,
        colorGrade: state.colorGrade,
        guides: this.guideMode,
        transparent: isTransparent,
        frameSeed: state.seed + state.frame * 31,
        letterbox: state.activeSubtitles.some((s) => s.position === "cinema"),
        ...(state.bpm !== undefined ? { bpm: state.bpm } : {})
      };
      drawOverlaysToCanvas2D(ctx, { ...sharedOpts, layerPass: "pre-video" });
      drawOverlaysToCanvas2D(ctx, { ...sharedOpts, layerPass: "post-video" });
      if (state.activeGraphics.length > 0) {
        await drawGraphicsToCanvas2D(ctx, state.activeGraphics, this.width, this.height, {
          fontDataUris: this.loadedFontDataUris,
          imageDataUris: this.loadedImageDataUris
        });
      }
      drawOverlaysToCanvas2D(ctx, { ...sharedOpts, layerPass: "post-graphic" });
    }
  }

  async captureFrame(format: "rgba" | "png-data-url" = "png-data-url"): Promise<FrameCaptureResult> {
    if (!this.canvas || !this.ctx) throw new Error("Canvas2DSoftwareAdapter not initialized.");
    if (format === "rgba") {
      const img = this.ctx.getImageData(0, 0, this.width, this.height);
      return { frame: this.currentFrame, width: this.width, height: this.height, rgba: new Uint8Array(img.data.buffer) };
    }
    return {
      frame: this.currentFrame,
      width: this.width,
      height: this.height,
      pngDataUrl: this.canvas.toDataURL("image/png")
    };
  }

  getAllocatedResourceCount() {
    return { geometries: 0, materials: 0, textures: 0 };
  }

  dispose(): void {
    this.canvas = undefined;
    this.ctx = undefined;
  }
}

export function createCanvas2DSoftwareAdapter(): RendererAdapter {
  return new Canvas2DSoftwareAdapter();
}
