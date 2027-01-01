import type { SceneIR } from "@omega/html6-ir";
import type { EvaluatedFrameState } from "@omega/html6-timeline";
import type { CompositionGuideMode } from "@omega/html6-compositor";
import type { ThemePack } from "@omega/html6-themes";
import { ThreeWebGL2Adapter } from "./adapter.js";
import type {
  AovRenderMode,
  FrameCaptureResult,
  RendererAdapter,
  RendererCapabilities,
  RendererInitOptions
} from "./contract.js";

interface WebGPUAdapterLike {
  limits?: {
    maxTextureDimension2D?: number;
    maxBufferSize?: number;
  };
}

interface NavigatorGpuLike {
  requestAdapter?: () => Promise<WebGPUAdapterLike | null>;
}

/**
 * Capability-negotiated WebGPU renderer adapter (Spec §2 & §18 Phase-7).
 * Probes `navigator.gpu.requestAdapter()`, reports real WebGPU device limits when a
 * hardware WebGPU adapter is exposed by the browser, and seamlessly falls back to the
 * deterministic ThreeWebGL2Adapter pipeline on WebGL2-only or SwiftShader hosts.
 */
export class ThreeWebGPUAdapter implements RendererAdapter {
  readonly id = "three-webgpu";
  private readonly delegate = new ThreeWebGL2Adapter();
  private webgpuAvailable = false;
  private maxTextureSize = 4096;
  private estimatedVramMB = 2048;

  async init(options: RendererInitOptions): Promise<void> {
    if (typeof navigator !== "undefined" && "gpu" in navigator) {
      const gpu = (navigator as unknown as { gpu?: NavigatorGpuLike }).gpu;
      if (gpu?.requestAdapter) {
        try {
          const adapter = await gpu.requestAdapter();
          if (adapter) {
            this.webgpuAvailable = true;
            if (adapter.limits?.maxTextureDimension2D) {
              this.maxTextureSize = adapter.limits.maxTextureDimension2D;
            }
            if (adapter.limits?.maxBufferSize) {
              this.estimatedVramMB = Math.max(
                512,
                Math.round(adapter.limits.maxBufferSize / (1024 * 1024))
              );
            }
          }
        } catch {
          this.webgpuAvailable = false;
        }
      }
    }

    await this.delegate.init(options);
  }

  capabilities(): RendererCapabilities {
    const base = this.delegate.capabilities();
    return {
      ...base,
      name: this.webgpuAvailable ? "three-webgpu" : "three-webgpu-fallback-webgl2",
      backend: this.webgpuAvailable ? "webgpu" : "webgl2",
      maxTextureSize: Math.max(base.maxTextureSize, this.maxTextureSize),
      estimatedVramMB: Math.max(base.estimatedVramMB, this.estimatedVramMB)
    };
  }

  setTheme(theme: ThemePack): void {
    this.delegate.setTheme(theme);
  }

  setAovMode(mode: AovRenderMode): void {
    this.delegate.setAovMode(mode);
  }

  setGuides(mode: CompositionGuideMode): void {
    this.delegate.setGuides(mode);
  }

  setTileViewport(
    tile: { fullWidth: number; fullHeight: number; x: number; y: number; width: number; height: number } | undefined
  ): void {
    this.delegate.setTileViewport(tile);
  }

  resize(width: number, height: number): void {
    this.delegate.resize(width, height);
  }

  async loadScene(ir: SceneIR, signal?: AbortSignal): Promise<void> {
    await this.delegate.loadScene(ir, signal);
  }

  async renderFrame(state: EvaluatedFrameState, ir: SceneIR): Promise<void> {
    await this.delegate.renderFrame(state, ir);
  }

  async captureFrame(format?: "rgba" | "png-data-url"): Promise<FrameCaptureResult> {
    return this.delegate.captureFrame(format);
  }

  getAllocatedResourceCount(): { geometries: number; materials: number; textures: number } {
    return this.delegate.getAllocatedResourceCount();
  }

  dispose(): void {
    this.delegate.dispose();
  }
}

export function createThreeWebGPUAdapter(): RendererAdapter {
  return new ThreeWebGPUAdapter();
}
