import { canonicalJsonStringify, sha256String, type QualityProfile } from "@omega/html6-ir";

export type RenderPassKind = "shadow" | "opaque" | "transparent" | "effects" | "tonemap" | "overlay";
export type AovKind = "depth" | "normals" | "objectId" | "motion" | "alpha";

export interface RenderPassDescriptor {
  id: string;
  kind: RenderPassKind;
  dependsOn: string[];
  cacheable: boolean;
  colorSpace: "linear" | "srgb";
  premultipliedAlpha: boolean;
  aovs?: AovKind[];
}

export interface RenderGraphPlan {
  passes: RenderPassDescriptor[];
  width: number;
  height: number;
  renderScale: number;
  estimatedVramBytes: number;
}

export interface TileViewport {
  col: number;
  row: number;
  x: number;
  y: number;
  width: number;
  height: number;
  overlapPx: number;
  innerX: number;
  innerY: number;
  innerWidth: number;
  innerHeight: number;
}

export function renderScaleForQuality(quality: QualityProfile): number {
  switch (quality) {
    case "low":
      return 0.5;
    case "medium":
      return 0.75;
    case "high":
    case "auto":
    default:
      return 1.0;
  }
}

/**
 * Estimates RGBA16F + depth + shadow map render target memory to prevent VRAM exhaustion (Spec §13).
 */
export function estimatePassVramBytes(width: number, height: number, passCount = 3, shadowMapSize = 1024): number {
  const rgba16fFrame = width * height * 8; // 4 channels * 2 bytes
  const depthBuffer = width * height * 4;
  const shadowBytes = shadowMapSize * shadowMapSize * 4;
  return rgba16fFrame * passCount + depthBuffer + shadowBytes;
}

export function buildRenderGraphPlan(options: {
  width: number;
  height: number;
  quality: QualityProfile;
  shadowsEnabled: boolean;
  aovs?: AovKind[];
}): RenderGraphPlan {
  const renderScale = renderScaleForQuality(options.quality);
  const scaledW = Math.max(16, Math.round(options.width * renderScale));
  const scaledH = Math.max(16, Math.round(options.height * renderScale));

  const passes: RenderPassDescriptor[] = [];
  if (options.shadowsEnabled) {
    passes.push({
      id: "pass-shadow",
      kind: "shadow",
      dependsOn: [],
      cacheable: true,
      colorSpace: "linear",
      premultipliedAlpha: true
    });
  }
  passes.push({
    id: "pass-opaque",
    kind: "opaque",
    dependsOn: options.shadowsEnabled ? ["pass-shadow"] : [],
    cacheable: true,
    colorSpace: "linear",
    premultipliedAlpha: true,
    ...(options.aovs && options.aovs.length > 0 ? { aovs: options.aovs } : {})
  });
  passes.push({
    id: "pass-transparent",
    kind: "transparent",
    dependsOn: ["pass-opaque"],
    cacheable: false,
    colorSpace: "linear",
    premultipliedAlpha: true
  });
  passes.push({
    id: "pass-effects",
    kind: "effects",
    dependsOn: ["pass-transparent"],
    cacheable: false,
    colorSpace: "linear",
    premultipliedAlpha: true
  });
  passes.push({
    id: "pass-tonemap",
    kind: "tonemap",
    dependsOn: ["pass-effects"],
    cacheable: false,
    colorSpace: "srgb",
    premultipliedAlpha: true
  });
  passes.push({
    id: "pass-overlay",
    kind: "overlay",
    dependsOn: ["pass-tonemap"],
    cacheable: false,
    colorSpace: "srgb",
    premultipliedAlpha: true
  });

  return {
    passes,
    width: scaledW,
    height: scaledH,
    renderScale,
    estimatedVramBytes: estimatePassVramBytes(scaledW, scaledH)
  };
}

/**
 * Computes tiled export viewports with pixel overlap for screen-space post filters (Spec §7).
 */
export function computeTiledViewports(
  fullWidth: number,
  fullHeight: number,
  tileSize = 1024,
  overlapPx = 32
): TileViewport[] {
  const cols = Math.max(1, Math.ceil(fullWidth / tileSize));
  const rows = Math.max(1, Math.ceil(fullHeight / tileSize));
  const tiles: TileViewport[] = [];

  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const innerX = col * tileSize;
      const innerY = row * tileSize;
      const innerWidth = Math.min(tileSize, fullWidth - innerX);
      const innerHeight = Math.min(tileSize, fullHeight - innerY);
      const x = Math.max(0, innerX - overlapPx);
      const y = Math.max(0, innerY - overlapPx);
      const right = Math.min(fullWidth, innerX + innerWidth + overlapPx);
      const bottom = Math.min(fullHeight, innerY + innerHeight + overlapPx);
      tiles.push({
        col,
        row,
        x,
        y,
        width: right - x,
        height: bottom - y,
        overlapPx,
        innerX,
        innerY,
        innerWidth,
        innerHeight
      });
    }
  }
  return tiles;
}

export interface PassCacheKeyInput {
  geometryHash: string;
  materialHash: string;
  cameraHash: string;
  lightingHash: string;
  timeDependencyHash: string;
  rendererId: string;
  quality: QualityProfile;
}

export function computePassCacheKey(input: PassCacheKeyInput): string {
  return sha256String(canonicalJsonStringify(input));
}

/**
 * Bounded LRU pass cache tracking estimated GPU/CPU byte budget with explicit invalidation.
 */
export class BoundedPassCache<T> {
  private readonly entries = new Map<string, { value: T; bytes: number }>();
  private currentBytes = 0;

  constructor(private readonly maxBytes = 64 * 1024 * 1024) {}

  get(key: string): T | undefined {
    const found = this.entries.get(key);
    if (!found) return undefined;
    // Refresh LRU order
    this.entries.delete(key);
    this.entries.set(key, found);
    return found.value;
  }

  set(key: string, value: T, bytes: number): void {
    if (this.entries.has(key)) {
      this.delete(key);
    }
    while (this.currentBytes + bytes > this.maxBytes && this.entries.size > 0) {
      const oldestKey = this.entries.keys().next().value;
      if (oldestKey === undefined) break;
      this.delete(oldestKey);
    }
    if (bytes <= this.maxBytes) {
      this.entries.set(key, { value, bytes });
      this.currentBytes += bytes;
    }
  }

  delete(key: string): boolean {
    const existing = this.entries.get(key);
    if (!existing) return false;
    this.currentBytes -= existing.bytes;
    return this.entries.delete(key);
  }

  clear(): void {
    this.entries.clear();
    this.currentBytes = 0;
  }

  stats(): { entries: number; bytes: number; maxBytes: number } {
    return { entries: this.entries.size, bytes: this.currentBytes, maxBytes: this.maxBytes };
  }
}
