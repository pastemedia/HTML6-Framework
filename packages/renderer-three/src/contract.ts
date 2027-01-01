import type { QualityProfile, SceneIR } from "@omega/html6-ir";
import type { EvaluatedFrameState } from "@omega/html6-timeline";
import type { AssetResolver } from "@omega/html6-assets";
import type { ThemePack } from "@omega/html6-themes";
import type { AovKind, CompositionGuideMode } from "@omega/html6-compositor";

export type AovRenderMode = "beauty" | AovKind;

export interface RendererCapabilities {
  backend: "webgl2" | "webgpu" | "canvas2d" | "software";
  name: string;
  maxTextureSize: number;
  supportsFloatTextures: boolean;
  supportsShadows: boolean;
  supportsInstancing: boolean;
  supportedAovs: readonly AovKind[];
  estimatedVramMB: number;
}

export interface RendererInitOptions {
  canvas?: HTMLCanvasElement;
  width: number;
  height: number;
  quality: QualityProfile;
  theme: ThemePack;
  assetResolver?: AssetResolver;
  preserveDrawingBuffer?: boolean;
  transparent?: boolean;
}

export interface FrameCaptureResult {
  frame: number;
  width: number;
  height: number;
  rgba?: Uint8Array;
  pngDataUrl?: string;
}

/**
 * Renderer-neutral adapter contract (Spec §3).
 * Implementations (Three.js WebGL2, Canvas2D CPU software fallback, future WebGPU)
 * negotiate capabilities and NEVER expose engine-specific scene-graph objects publicly.
 */
export interface RendererAdapter {
  readonly id: string;
  capabilities(): RendererCapabilities;
  init(options: RendererInitOptions): Promise<void>;
  loadScene(ir: SceneIR, signal?: AbortSignal): Promise<void>;
  setTheme(theme: ThemePack): void;
  setAovMode?(mode: AovRenderMode): void;
  setGuides?(mode: CompositionGuideMode): void;
  setTileViewport?(tile: { fullWidth: number; fullHeight: number; x: number; y: number; width: number; height: number } | undefined): void;
  resize(width: number, height: number): void;
  renderFrame(state: EvaluatedFrameState, ir: SceneIR): Promise<void>;
  captureFrame(format?: "rgba" | "png-data-url"): Promise<FrameCaptureResult>;
  getAllocatedResourceCount(): { geometries: number; materials: number; textures: number };
  dispose(): void;
}
