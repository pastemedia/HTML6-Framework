/**
 * Browser WebCodecs VP8/VP9 VideoEncoder + IVF Container Muxer (Spec §10).
 * Allows supported Chromium browsers to export video blobs client-side without
 * bundling FFmpeg into the web runtime.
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

export interface EncodedVideoPacket {
  data: Uint8Array;
  timestampUs: number;
}

/**
 * Pure-TS IVF container muxer wrapping VP8/VP9 elementary packets into a valid `.ivf`
 * bitstream playable by FFmpeg, VLC, and Chromium decoders.
 */
export function muxIvfContainer(
  packets: readonly EncodedVideoPacket[],
  width: number,
  height: number,
  fpsNum: number,
  fpsDen: number,
  fourcc: "VP80" | "VP90" = "VP90"
): Uint8Array {
  let totalBytes = 32;
  for (const p of packets) {
    totalBytes += 12 + p.data.byteLength;
  }
  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);

  // 32-byte IVF header
  out.set([0x44, 0x4b, 0x49, 0x46], 0); // "DKIF"
  view.setUint16(4, 0, true); // version 0
  view.setUint16(6, 32, true); // header length
  for (let i = 0; i < 4; i++) out[8 + i] = fourcc.charCodeAt(i);
  view.setUint16(12, width, true);
  view.setUint16(14, height, true);
  view.setUint32(16, fpsNum, true); // timebase denominator (rate)
  view.setUint32(20, fpsDen, true); // timebase numerator (scale)
  view.setUint32(24, packets.length, true);
  view.setUint32(28, 0, true);

  let pos = 32;
  for (let i = 0; i < packets.length; i++) {
    const pkt = packets[i]!;
    view.setUint32(pos, pkt.data.byteLength, true);
    view.setUint32(pos + 4, i, true); // 64-bit PTS low word (frame index)
    view.setUint32(pos + 8, 0, true); // 64-bit PTS high word
    out.set(pkt.data, pos + 12);
    pos += 12 + pkt.data.byteLength;
  }
  return out;
}

/**
 * Browser WebCodecs streaming encoder wrapping VideoEncoder + IVF muxer.
 */
export class WebCodecsStreamExporter {
  private readonly packets: EncodedVideoPacket[] = [];
  private encoder: {
    configure(cfg: Record<string, unknown>): void;
    encode(frame: unknown, opts?: Record<string, unknown>): void;
    flush(): Promise<void>;
    close(): void;
  } | undefined;
  private frameIndex = 0;

  constructor(
    private readonly width: number,
    private readonly height: number,
    private readonly fpsNum = 24,
    private readonly fpsDen = 1,
    private readonly codec: "vp09.00.10.08" | "vp8" = "vp09.00.10.08"
  ) {}

  start(bitrate = 2_000_000): void {
    const cap = detectWebCodecsSupport();
    if (!cap.supported) throw new Error(cap.reason);
    const VideoEncoderCtor = (globalThis as unknown as { VideoEncoder: new (init: Record<string, unknown>) => NonNullable<WebCodecsStreamExporter["encoder"]> }).VideoEncoder;
    this.encoder = new VideoEncoderCtor({
      output: (chunk: { byteLength: number; timestamp: number; copyTo(dst: Uint8Array): void }) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        this.packets.push({ data, timestampUs: chunk.timestamp });
      },
      error: (e: unknown) => {
        throw e;
      }
    });
    this.encoder.configure({
      codec: this.codec,
      width: this.width,
      height: this.height,
      bitrate,
      framerate: this.fpsNum / this.fpsDen
    });
  }

  encodeCanvas(canvas: HTMLCanvasElement): void {
    if (!this.encoder) throw new Error("WebCodecsStreamExporter.start() must be called first.");
    const VideoFrameCtor = (globalThis as unknown as { VideoFrame: new (src: HTMLCanvasElement, init: Record<string, unknown>) => { close(): void } }).VideoFrame;
    const timestampUs = Math.round((this.frameIndex * 1_000_000 * this.fpsDen) / this.fpsNum);
    const frame = new VideoFrameCtor(canvas, { timestamp: timestampUs });
    this.encoder.encode(frame, { keyFrame: this.frameIndex % 48 === 0 });
    frame.close();
    this.frameIndex++;
  }

  async finish(): Promise<Uint8Array> {
    if (!this.encoder) throw new Error("WebCodecsStreamExporter not started.");
    await this.encoder.flush();
    this.encoder.close();
    this.encoder = undefined;
    return muxIvfContainer(
      this.packets,
      this.width,
      this.height,
      this.fpsNum,
      this.fpsDen,
      this.codec === "vp8" ? "VP80" : "VP90"
    );
  }
}
