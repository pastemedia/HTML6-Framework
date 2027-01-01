import { execFile, spawn, type ChildProcessByStdio } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Writable, Readable } from "node:stream";
import { promisify } from "node:util";
import { fpsToString, type RationalFps } from "@omega/html6-ir";

const execFileAsync = promisify(execFile);

export interface MediaProbeResult {
  frameCount: number;
  videoDurationSeconds: number;
  audioDurationSeconds?: number;
  width: number;
  height: number;
  videoCodec: string;
  pixFmt?: string;
  hasAlpha?: boolean;
  audioCodec?: string;
}

export async function checkFfmpegAvailable(): Promise<{ ffmpeg: boolean; ffprobe: boolean; version?: string }> {
  try {
    const { stdout } = await execFileAsync("ffmpeg", ["-version"]);
    const firstLine = stdout.split(/\r?\n/)[0]?.trim();
    await execFileAsync("ffprobe", ["-version"]);
    return { ffmpeg: true, ffprobe: true, ...(firstLine ? { version: firstLine } : {}) };
  } catch {
    return { ffmpeg: false, ffprobe: false };
  }
}

export interface StreamingEncoderOptions {
  format: "mp4" | "webm" | "mov";
  width: number;
  height: number;
  fps: RationalFps;
  outputPath: string;
  audioWavPath?: string;
  inputFormat?: "rgba" | "png";
  transparent?: boolean;
}

export interface StreamingEncoderHandle {
  writeFrame(bytes: Uint8Array): Promise<void>;
  finish(): Promise<string>;
  abort(): void;
}

function appendCodecArgs(
  args: string[],
  format: "mp4" | "webm" | "mov",
  transparent: boolean,
  hasAudio: boolean
): void {
  if (format === "webm") {
    if (transparent) {
      args.push(
        "-c:v", "libvpx-vp9",
        "-pix_fmt", "yuva420p",
        "-auto-alt-ref", "0",
        "-b:v", "0",
        "-crf", "24"
      );
    } else {
      args.push(
        "-c:v", "libvpx-vp9",
        "-pix_fmt", "yuv420p",
        "-b:v", "0",
        "-crf", "30"
      );
    }
    if (hasAudio) {
      args.push("-c:a", "libopus", "-b:a", "128k");
    }
  } else if (format === "mov") {
    args.push(
      "-c:v", "prores_ks",
      "-profile:v", transparent ? "4" : "3",
      "-vendor", "apl0",
      "-pix_fmt", transparent ? "yuva444p10le" : "yuv422p10le"
    );
    if (hasAudio) {
      args.push("-c:a", "pcm_s16le", "-ar", "48000");
    }
  } else {
    args.push(
      "-c:v", "libx264",
      "-preset", "fast",
      "-crf", "20",
      "-pix_fmt", "yuv420p",
      "-color_primaries", "bt709",
      "-color_trc", "bt709",
      "-colorspace", "bt709",
      "-movflags", "+faststart"
    );
    if (hasAudio) {
      args.push("-c:a", "aac", "-b:a", "192k", "-ar", "48000");
    }
  }
}

function extForFormat(format: "mp4" | "webm" | "mov"): string {
  if (format === "webm") return ".webm";
  if (format === "mov") return ".mov";
  return ".mp4";
}

/**
 * Spawns FFmpeg with streaming stdin backpressure and atomic temp-file rename on completion (Spec §10).
 */
export function startStreamingFfmpegEncoder(opts: StreamingEncoderOptions): StreamingEncoderHandle {
  fs.mkdirSync(path.dirname(path.resolve(opts.outputPath)), { recursive: true });
  const ext = extForFormat(opts.format);
  const tempPath = `${opts.outputPath}.tmp-${process.pid}-${Date.now()}${ext}`;
  const fpsStr = fpsToString(opts.fps);
  const inputFmt = opts.inputFormat ?? "png";

  const args: string[] = ["-y", "-loglevel", "error"];
  if (inputFmt === "rgba") {
    args.push(
      "-f", "rawvideo",
      "-pix_fmt", "rgba",
      "-s", `${opts.width}x${opts.height}`,
      "-r", fpsStr,
      "-i", "pipe:0"
    );
  } else {
    args.push(
      "-f", "image2pipe",
      "-vcodec", "png",
      "-r", fpsStr,
      "-i", "pipe:0"
    );
  }

  if (opts.audioWavPath) {
    args.push("-i", opts.audioWavPath);
  }

  appendCodecArgs(args, opts.format, Boolean(opts.transparent), Boolean(opts.audioWavPath));

  if (opts.audioWavPath) {
    args.push("-shortest");
  }
  args.push(tempPath);

  const proc = spawn("ffmpeg", args, {
    stdio: ["pipe", "ignore", "pipe"]
  }) as ChildProcessByStdio<Writable, null, Readable>;

  let stderrBuf = "";
  proc.stderr.on("data", (chunk: Buffer) => {
    stderrBuf += chunk.toString("utf8");
  });

  const exitPromise = new Promise<void>((resolve, reject) => {
    proc.on("error", reject);
    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`FFmpeg exited with code ${code}: ${stderrBuf.trim()}`));
    });
  });

  return {
    async writeFrame(bytes: Uint8Array): Promise<void> {
      const ok = proc.stdin.write(bytes);
      if (!ok) {
        await new Promise<void>((resolve) => proc.stdin.once("drain", resolve));
      }
    },
    async finish(): Promise<string> {
      proc.stdin.end();
      await exitPromise;
      fs.renameSync(tempPath, opts.outputPath);
      return opts.outputPath;
    },
    abort(): void {
      try {
        proc.kill("SIGKILL");
      } catch {
        // ignore
      }
      if (fs.existsSync(tempPath)) {
        try {
          fs.unlinkSync(tempPath);
        } catch {
          // ignore
        }
      }
    }
  };
}

/**
 * Encodes an existing numbered PNG frame sequence (`frame_000000.png`...) into MP4/WebM/MOV
 * using atomic temp-file rename.
 */
export async function encodePngSequenceWithFfmpeg(opts: {
  framesDir: string;
  fps: RationalFps;
  format: "mp4" | "webm" | "mov";
  outputPath: string;
  startFrame?: number;
  audioWavPath?: string;
  transparent?: boolean;
}): Promise<string> {
  fs.mkdirSync(path.dirname(path.resolve(opts.outputPath)), { recursive: true });
  const ext = extForFormat(opts.format);
  const tempPath = `${opts.outputPath}.tmp-${process.pid}-${Date.now()}${ext}`;
  const fpsStr = fpsToString(opts.fps);

  const args: string[] = [
    "-y",
    "-loglevel", "error",
    "-framerate", fpsStr,
    "-start_number", String(opts.startFrame ?? 0),
    "-i", path.join(opts.framesDir, "frame_%06d.png")
  ];

  if (opts.audioWavPath) {
    args.push("-i", opts.audioWavPath);
  }

  appendCodecArgs(args, opts.format, Boolean(opts.transparent), Boolean(opts.audioWavPath));

  args.push(tempPath);
  await execFileAsync("ffmpeg", args);
  fs.renameSync(tempPath, opts.outputPath);
  return opts.outputPath;
}

/**
 * Probes an encoded video with ffprobe to verify exact frame count, pixel format, and A/V duration alignment.
 */
export async function probeMediaFile(filePath: string): Promise<MediaProbeResult> {
  const { stdout } = await execFileAsync("ffprobe", [
    "-v", "error",
    "-count_frames",
    "-show_streams",
    "-show_format",
    "-of", "json",
    filePath
  ]);

  const data = JSON.parse(stdout) as {
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      pix_fmt?: string;
      tags?: Record<string, string>;
      nb_read_frames?: string;
      nb_frames?: string;
      duration?: string;
      width?: number;
      height?: number;
    }>;
    format?: { duration?: string };
  };

  const vStream = data.streams?.find((s) => s.codec_type === "video");
  const aStream = data.streams?.find((s) => s.codec_type === "audio");
  if (!vStream) {
    throw new Error(`No video stream found in "${filePath}".`);
  }

  const frameCount = Number(vStream.nb_read_frames ?? vStream.nb_frames ?? 0);
  const videoDurationSeconds = Number(vStream.duration ?? data.format?.duration ?? 0);
  const audioDurationSeconds = aStream ? Number(aStream.duration ?? data.format?.duration ?? 0) : undefined;
  const pixFmt = vStream.pix_fmt;
  const hasAlpha = Boolean(
    pixFmt?.startsWith("yuva") ||
      pixFmt?.includes("rgba") ||
      pixFmt?.includes("bgra") ||
      vStream.tags?.alpha_mode === "1"
  );

  return {
    frameCount,
    videoDurationSeconds,
    ...(audioDurationSeconds !== undefined ? { audioDurationSeconds } : {}),
    width: Number(vStream.width ?? 0),
    height: Number(vStream.height ?? 0),
    videoCodec: vStream.codec_name ?? "unknown",
    ...(pixFmt ? { pixFmt } : {}),
    hasAlpha,
    ...(aStream?.codec_name ? { audioCodec: aStream.codec_name } : {})
  };
}
