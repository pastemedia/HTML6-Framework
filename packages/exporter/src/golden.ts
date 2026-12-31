import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export interface FrameDiffMetrics {
  width: number;
  height: number;
  meanAbsError: number; // [0..255]
  rmse: number;
  psnrDb: number; // Infinity when identical
  maxChannelDelta: number;
  identical: boolean;
}

/**
 * Pixel-level golden frame comparison metric (MAE, RMSE, PSNR, max delta) for Spec §17 regression tests.
 */
export function compareRgbaBuffers(
  a: Uint8Array,
  b: Uint8Array,
  width: number,
  height: number
): FrameDiffMetrics {
  if (a.byteLength !== b.byteLength) {
    throw new Error(`Frame buffer size mismatch: ${a.byteLength} vs ${b.byteLength}`);
  }
  const len = a.byteLength;
  let sumAbs = 0;
  let sumSq = 0;
  let maxDelta = 0;

  for (let i = 0; i < len; i++) {
    const d = Math.abs(a[i]! - b[i]!);
    sumAbs += d;
    sumSq += d * d;
    if (d > maxDelta) maxDelta = d;
  }

  const mae = sumAbs / Math.max(1, len);
  const mse = sumSq / Math.max(1, len);
  const rmse = Math.sqrt(mse);
  const psnrDb = mse === 0 ? Infinity : 20 * Math.log10(255 / rmse);

  return {
    width,
    height,
    meanAbsError: Number(mae.toFixed(4)),
    rmse: Number(rmse.toFixed(4)),
    psnrDb: Number.isFinite(psnrDb) ? Number(psnrDb.toFixed(2)) : Infinity,
    maxChannelDelta: maxDelta,
    identical: maxDelta === 0
  };
}

/**
 * Decodes two PNG images to raw RGBA via FFmpeg and computes golden-frame PSNR/MAE metrics.
 */
export async function comparePngFiles(
  pngPathA: string,
  pngPathB: string,
  width: number,
  height: number
): Promise<FrameDiffMetrics> {
  const decodeRaw = async (file: string): Promise<Uint8Array> => {
    const { stdout } = await execFileAsync(
      "ffmpeg",
      ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgba", "-"],
      { encoding: "buffer", maxBuffer: width * height * 4 + 1024 * 1024 }
    );
    return new Uint8Array(stdout);
  };
  const [bufA, bufB] = await Promise.all([decodeRaw(pngPathA), decodeRaw(pngPathB)]);
  return compareRgbaBuffers(bufA, bufB, width, height);
}

/**
 * Generates a compact WebP preview thumbnail (`preview.webp`) from a rendered PNG frame for `.aiv` packages.
 */
export async function createPreviewWebp(
  inputPngPath: string,
  outputWebpPath: string,
  maxWidth = 640
): Promise<Uint8Array> {
  fs.mkdirSync(path.dirname(path.resolve(outputWebpPath)), { recursive: true });
  await execFileAsync("ffmpeg", [
    "-y",
    "-v", "error",
    "-i", inputPngPath,
    "-vf", `scale=${maxWidth}:-1`,
    "-quality", "82",
    outputWebpPath
  ]);
  return new Uint8Array(fs.readFileSync(outputWebpPath));
}
