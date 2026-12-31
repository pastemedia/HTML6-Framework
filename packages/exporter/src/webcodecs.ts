/**
 * Browser WebCodecs capability check & streaming encoder adapter scaffold (Spec §10).
 * Allows browser apps to encode H.264/VP9 frames when WebCodecs VideoEncoder is available,
 * without bundling desktop FFmpeg binaries into the web runtime.
 */
export interface WebCodecsCapability {
  supported: boolean;
  reason?: string;
}

export function detectWebCodecsSupport(): WebCodecsCapability {
  const g = globalThis as unknown as { VideoEncoder?: unknown; VideoFrame?: unknown };
  if (typeof g.VideoEncoder === "function" && typeof g.VideoFrame === "function") {
    return { supported: true };
  }
  return {
    supported: false,
    reason: "WebCodecs VideoEncoder/VideoFrame API is not available in this runtime. Use desktop/CLI FFmpeg export."
  };
}
