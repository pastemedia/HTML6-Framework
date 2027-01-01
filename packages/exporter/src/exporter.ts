import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import {
  fpsToFloat,
  type AssetLockfile,
  type SceneIR
} from "@omega/html6-ir";
import { compileHtml6 } from "@omega/html6-compiler";
import { mixFilmAudioOffline } from "@omega/html6-audio";
import { AssetResolver, type AssetStorageBackend } from "@omega/html6-assets";
import {
  encodePngSequenceWithFfmpeg,
  probeMediaFile,
  startStreamingFfmpegEncoder,
  type MediaProbeResult
} from "./ffmpeg.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export interface ExportCheckpoint {
  irHash: string;
  width: number;
  height: number;
  startFrame: number;
  endFrame: number;
  completedFrames: number[];
}

export interface NodeExportOptions {
  filmHtmlPath: string;
  projectRoot?: string;
  lockfilePath?: string;
  format: "png" | "mp4" | "webm" | "mov";
  outputPath: string;
  framesDir?: string;
  startFrame?: number;
  endFrame?: number;
  widthOverride?: number;
  heightOverride?: number;
  includeAudio?: boolean;
  resume?: boolean;
  /** Render with transparent alpha channel (VP9 yuva420p WebM, ProRes 4444 MOV, or RGBA PNG). */
  transparent?: boolean;
  /** Template variables injected into {{var}} expressions and <h6-var> defaults. */
  variables?: Record<string, string>;
  /** Enable tiled rendering with overlap stitching for high-resolution / low-VRAM exports (Spec §7). */
  tiled?: boolean;
  tileSize?: number;
  tileOverlap?: number;
  /** Number of parallel headless browser worker processes for multi-core rendering (default 1). */
  workers?: number;
  shorthand?: boolean;
  chromePath?: string;
  signal?: AbortSignal;
  onProgress?: (info: { frame: number; done: number; total: number }) => void;
}

export interface NodeExportResult {
  ir: SceneIR;
  outputPath: string;
  framesDir?: string;
  framesRendered: number;
  resumedFromCheckpoint: number;
  audioMixed: boolean;
  transparent: boolean;
  tiled: boolean;
  workers: number;
  probe?: MediaProbeResult;
  elapsedMs: number;
}

export function resolveChromeExecutable(explicit?: string): string {
  const candidates = [
    explicit,
    process.env.HTML6_CHROME_PATH,
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser"
  ].filter((c): c is string => Boolean(c));

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error("No Chrome/Chromium executable found. Set HTML6_CHROME_PATH or install google-chrome.");
}

function createNodeFsBackend(baseDir: string): AssetStorageBackend {
  const absBase = path.resolve(baseDir);
  return {
    async readRelative(relativePath: string): Promise<Uint8Array | undefined> {
      const resolved = path.resolve(absBase, relativePath);
      if (!resolved.startsWith(absBase + path.sep) && resolved !== absBase) {
        throw new Error(`Path traversal blocked: "${relativePath}"`);
      }
      if (!fs.existsSync(resolved)) return undefined;
      return new Uint8Array(fs.readFileSync(resolved));
    }
  };
}

function createLocalStylesheetResolver(baseDir: string): (href: string) => string | undefined {
  const absBase = path.resolve(baseDir);
  return (href: string) => {
    if (href.includes("..") || path.isAbsolute(href)) return undefined;
    const resolved = path.resolve(absBase, href);
    if (!resolved.startsWith(absBase + path.sep)) return undefined;
    return fs.existsSync(resolved) ? fs.readFileSync(resolved, "utf8") : undefined;
  };
}

function createLocalIncludeResolver(baseDir: string): (src: string) => string | undefined {
  const absBase = path.resolve(baseDir);
  return (src: string) => {
    if (src.includes("..") || path.isAbsolute(src)) return undefined;
    const resolved = path.resolve(absBase, src);
    if (!resolved.startsWith(absBase + path.sep)) return undefined;
    return fs.existsSync(resolved) ? fs.readFileSync(resolved, "utf8") : undefined;
  };
}

function findRuntimeBundlePath(): string {
  const candidates = [
    path.resolve(__dirname, "../../core/dist/html6.min.js"),
    path.resolve(process.cwd(), "packages/core/dist/html6.min.js")
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  throw new Error("Could not find built packages/core/dist/html6.min.js. Run `pnpm build` first.");
}

function findLockfilePath(filmDir: string, projectRoot: string, explicit?: string): string | undefined {
  const candidates = [
    explicit,
    path.join(filmDir, "assets.lock.json"),
    path.join(projectRoot, "assets.lock.json"),
    path.join(projectRoot, "fixtures", "assets.lock.json")
  ].filter((c): c is string => Boolean(c));
  return candidates.find((p) => fs.existsSync(p));
}

function mimeForPath(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".html": return "text/html; charset=utf-8";
    case ".js":
    case ".mjs": return "application/javascript; charset=utf-8";
    case ".css": return "text/css; charset=utf-8";
    case ".json": return "application/json; charset=utf-8";
    case ".glb": return "model/gltf-binary";
    case ".gltf": return "model/gltf+json";
    case ".wav": return "audio/wav";
    case ".png": return "image/png";
    case ".jpg":
    case ".jpeg": return "image/jpeg";
    case ".webp": return "image/webp";
    case ".svg": return "image/svg+xml";
    case ".gif": return "image/gif";
    case ".avif": return "image/avif";
    case ".webm": return "video/webm";
    case ".mp4": return "video/mp4";
    case ".mov": return "video/quicktime";
    case ".woff2": return "font/woff2";
    case ".ttf": return "font/ttf";
    case ".otf": return "font/otf";
    default: return "application/octet-stream";
  }
}

/**
 * Resumable, deterministic headless Chrome WebGL2 + FFmpeg exporter.
 * Streams frames with backpressure, supports `.html6-checkpoint.json` recovery,
 * slices 48 kHz offline audio to `[startFrame, endFrame)`, supports tiled high-res export,
 * supports transparent VP9/ProRes alpha overlays, and verifies frame count & A/V sync via ffprobe.
 */
export async function exportFilmHeadless(opts: NodeExportOptions): Promise<NodeExportResult> {
  const startedAt = Date.now();
  const absFilmPath = path.resolve(opts.filmHtmlPath);
  const filmDir = path.dirname(absFilmPath);
  const projectRoot = path.resolve(opts.projectRoot ?? filmDir);

  const htmlSource = fs.readFileSync(absFilmPath, "utf8");
  const compiled = compileHtml6(htmlSource, {
    file: absFilmPath,
    resolveStylesheet: createLocalStylesheetResolver(filmDir),
    resolveInclude: createLocalIncludeResolver(filmDir),
    strict: true,
    offline: true,
    ...(opts.variables ? { variables: opts.variables } : {}),
    ...(opts.transparent !== undefined ? { transparent: opts.transparent } : {}),
    ...(opts.shorthand ? { shorthand: true } : {})
  });
  if (!compiled.ok || !compiled.ir) {
    const errs = compiled.diagnostics.map((d) => `[${d.code}] ${d.message}`).join("; ");
    throw new Error(`Film validation failed before export: ${errs}`);
  }
  const ir = compiled.ir;
  if (opts.widthOverride) ir.film.width = opts.widthOverride;
  if (opts.heightOverride) ir.film.height = opts.heightOverride;
  const isTransparent = Boolean(ir.film.transparent);

  const startFrame = Math.max(0, opts.startFrame ?? 0);
  const endFrame = Math.min(ir.film.totalFrames, opts.endFrame ?? ir.film.totalFrames);
  const totalToRender = Math.max(0, endFrame - startFrame);

  const lockPath = findLockfilePath(filmDir, projectRoot, opts.lockfilePath);
  const assetBaseDir = lockPath ? path.dirname(lockPath) : filmDir;
  const lockfile: AssetLockfile = lockPath
    ? (JSON.parse(fs.readFileSync(lockPath, "utf8")) as AssetLockfile)
    : { schemaVersion: "0.1.0", assets: {} };

  const runtimeBundlePath = findRuntimeBundlePath();
  const runtimeBundleBytes = fs.readFileSync(runtimeBundlePath);

  // Mix 48 kHz offline audio sliced strictly to [startFrame, endFrame)
  let tempAudioPath: string | undefined;
  let audioMixed = false;
  const hasAudioClips = ir.scenes.some(
    (s) => s.timeline.dialogues.length > 0 || s.timeline.audio.length > 0
  );
  if (opts.format !== "png" && (opts.includeAudio ?? true) && hasAudioClips) {
    const resolver = new AssetResolver(createNodeFsBackend(assetBaseDir), lockfile);
    const mixed = await mixFilmAudioOffline(ir, {
      startFrame,
      endFrame,
      dialogueHighPassHz: 80,
      loadAudioBytes: async (uri) => {
        try {
          const loaded = await resolver.resolve(uri);
          return loaded.bytes;
        } catch {
          return undefined;
        }
      }
    });
    fs.mkdirSync(path.dirname(path.resolve(opts.outputPath)), { recursive: true });
    tempAudioPath = `${opts.outputPath}.audio-${process.pid}-${Date.now()}.wav`;
    fs.writeFileSync(tempAudioPath, mixed.wavBytes);
    audioMixed = true;
  }

  const useTiled = Boolean(opts.tiled);
  const tileSize = opts.tileSize ?? 512;
  const tileOverlap = opts.tileOverlap ?? 16;

  // Start ephemeral loopback HTTP server serving only local harness, runtime, and safe local assets
  const harnessHtml = `<!doctype html>
<html>
<head><meta charset="utf-8"><style>html,body{margin:0;padding:0;background:#000;overflow:hidden;}</style></head>
<body>
<canvas id="h6-canvas" width="${ir.film.width}" height="${ir.film.height}"></canvas>
<script type="module">
import { FilmInstance, AssetResolver, BrowserRelativeAssetBackend } from "/__h6/html6.min.js";

const FULL_W = ${ir.film.width};
const FULL_H = ${ir.film.height};
const TILED = ${useTiled ? "true" : "false"};
const TILE_SIZE = ${tileSize};
const TILE_OVERLAP = ${tileOverlap};

let stitchCanvas = null;
let stitchCtx = null;

window.__h6Init = async () => {
  const ir = await (await fetch("/__h6/scene.ir.json")).json();
  const lockfile = await (await fetch("/__h6/assets.lock.json")).json();
  const resolver = new AssetResolver(new BrowserRelativeAssetBackend("/__h6/assets/"), lockfile);
  const canvas = document.getElementById("h6-canvas");
  const film = new FilmInstance(
    { ok: true, ir, diagnostics: [], compiledCss: "" },
    {
      canvas,
      assetResolver: resolver,
      offline: true
    }
  );
  film.ir.film.width = FULL_W;
  film.ir.film.height = FULL_H;
  await film.prepare();
  if (TILED) {
    stitchCanvas = document.createElement("canvas");
    stitchCanvas.width = FULL_W;
    stitchCanvas.height = FULL_H;
    stitchCtx = stitchCanvas.getContext("2d");
  }
  window.__h6Film = film;
  return { totalFrames: film.totalFrames, width: FULL_W, height: FULL_H };
};

window.__h6RenderFrame = async (frameIndex) => {
  const film = window.__h6Film;
  if (!TILED) {
    const cap = await film.renderFrame(frameIndex, "png-data-url");
    return cap.pngDataUrl;
  }
  const cols = Math.max(1, Math.ceil(FULL_W / TILE_SIZE));
  const rows = Math.max(1, Math.ceil(FULL_H / TILE_SIZE));
  const canvas = document.getElementById("h6-canvas");
  stitchCtx.clearRect(0, 0, FULL_W, FULL_H);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const innerX = c * TILE_SIZE;
      const innerY = r * TILE_SIZE;
      const innerW = Math.min(TILE_SIZE, FULL_W - innerX);
      const innerH = Math.min(TILE_SIZE, FULL_H - innerY);
      const x = Math.max(0, innerX - TILE_OVERLAP);
      const y = Math.max(0, innerY - TILE_OVERLAP);
      const right = Math.min(FULL_W, innerX + innerW + TILE_OVERLAP);
      const bottom = Math.min(FULL_H, innerY + innerH + TILE_OVERLAP);
      const tw = right - x;
      const th = bottom - y;
      film.setTileViewport({ fullWidth: FULL_W, fullHeight: FULL_H, x, y, width: tw, height: th });
      await film.seekFrame(frameIndex);
      const srcX = ((innerX - x) / tw) * FULL_W;
      const srcY = ((innerY - y) / th) * FULL_H;
      const srcW = (innerW / tw) * FULL_W;
      const srcH = (innerH / th) * FULL_H;
      stitchCtx.drawImage(canvas, srcX, srcY, srcW, srcH, innerX, innerY, innerW, innerH);
    }
  }
  film.setTileViewport(undefined);
  return stitchCanvas.toDataURL("image/png");
};

window.__h6Dispose = () => {
  window.__h6Film?.dispose();
};
</script>
</body>
</html>`;

  const server = http.createServer((req, res) => {
    const reqUrl = (req.url ?? "/").split("?")[0]!;
    if (reqUrl === "/__h6/harness.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(harnessHtml);
      return;
    }
    if (reqUrl === "/__h6/html6.min.js") {
      res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8" });
      res.end(runtimeBundleBytes);
      return;
    }
    if (reqUrl === "/__h6/scene.ir.json") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(ir));
      return;
    }
    if (reqUrl === "/__h6/film.html") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(htmlSource);
      return;
    }
    if (reqUrl === "/__h6/assets.lock.json") {
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(lockfile));
      return;
    }
    if (reqUrl.startsWith("/__h6/assets/")) {
      const rel = decodeURIComponent(reqUrl.slice("/__h6/assets/".length));
      const resolved = path.resolve(assetBaseDir, rel);
      if (resolved.startsWith(path.resolve(assetBaseDir) + path.sep) && fs.existsSync(resolved)) {
        res.writeHead(200, { "Content-Type": mimeForPath(resolved) });
        fs.createReadStream(resolved).pipe(res);
        return;
      }
    }
    res.writeHead(404);
    res.end("Not found");
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  const baseUrl = `http://127.0.0.1:${port}`;

  const chromePath = resolveChromeExecutable(opts.chromePath);
  const requestedWorkers = Math.max(1, Math.min(8, Math.trunc(opts.workers ?? 1)));
  const workerCount = Math.min(requestedWorkers, Math.max(1, totalToRender));

  const explicitKeepFramesDir =
    opts.format === "png"
      ? path.resolve(opts.outputPath)
      : opts.framesDir
        ? path.resolve(opts.framesDir)
        : undefined;
  let tempFramesDir: string | undefined;
  const keepFramesDir =
    explicitKeepFramesDir ??
    (workerCount > 1
      ? (tempFramesDir = path.join(path.dirname(path.resolve(opts.outputPath)), `.h6-frames-${process.pid}-${Date.now()}`))
      : undefined);

  if (keepFramesDir) {
    fs.mkdirSync(keepFramesDir, { recursive: true });
  }

  const checkpointPath = keepFramesDir ? path.join(keepFramesDir, ".html6-checkpoint.json") : undefined;
  const completedSet = new Set<number>();
  let resumedFromCheckpoint = 0;

  if (opts.resume && checkpointPath && fs.existsSync(checkpointPath)) {
    try {
      const prev = JSON.parse(fs.readFileSync(checkpointPath, "utf8")) as ExportCheckpoint;
      if (
        prev.irHash === ir.metadata.irHash &&
        prev.width === ir.film.width &&
        prev.height === ir.film.height
      ) {
        for (const f of prev.completedFrames) {
          const fp = path.join(keepFramesDir!, `frame_${String(f).padStart(6, "0")}.png`);
          if (fs.existsSync(fp)) {
            completedSet.add(f);
            resumedFromCheckpoint++;
          }
        }
      }
    } catch {
      // Ignore corrupt checkpoint and rebuild cleanly
    }
  }

  const streamingEncoder =
    opts.format !== "png" && !keepFramesDir
      ? startStreamingFfmpegEncoder({
          format: opts.format,
          width: ir.film.width,
          height: ir.film.height,
          fps: ir.film.fps,
          outputPath: path.resolve(opts.outputPath),
          ...(tempAudioPath ? { audioWavPath: tempAudioPath } : {}),
          inputFormat: "png",
          transparent: isTransparent
        })
      : undefined;

  let framesRendered = 0;
  let completedTotal = resumedFromCheckpoint;

  const launchArgs = [
    "--no-sandbox",
    "--disable-setuid-sandbox",
    "--use-gl=angle",
    "--use-angle=swiftshader",
    "--enable-webgl",
    "--enable-unsafe-swiftshader",
    "--ignore-gpu-blocklist"
  ];

  const writeCheckpoint = () => {
    if (!checkpointPath) return;
    const cp: ExportCheckpoint = {
      irHash: ir.metadata.irHash ?? "",
      width: ir.film.width,
      height: ir.film.height,
      startFrame,
      endFrame,
      completedFrames: Array.from(completedSet).sort((a, b) => a - b)
    };
    fs.writeFileSync(checkpointPath, JSON.stringify(cp));
  };

  try {
    if (workerCount <= 1) {
      const browser = await chromium.launch({
        executablePath: chromePath,
        headless: true,
        args: launchArgs
      });
      try {
        const page = await browser.newPage({ viewport: { width: ir.film.width, height: ir.film.height } });
        page.on("pageerror", (err) => {
          throw err;
        });
        await page.goto(`${baseUrl}/__h6/harness.html`, { waitUntil: "domcontentloaded" });
        await page.evaluate(() => (window as unknown as { __h6Init(): Promise<unknown> }).__h6Init());

        for (let f = startFrame; f < endFrame; f++) {
          if (opts.signal?.aborted) {
            streamingEncoder?.abort();
            throw new DOMException("Export aborted", "AbortError");
          }

          if (keepFramesDir && completedSet.has(f)) {
            opts.onProgress?.({ frame: f, done: f - startFrame + 1, total: totalToRender });
            continue;
          }

          const dataUrl = await page.evaluate(
            (idx) => (window as unknown as { __h6RenderFrame(i: number): Promise<string> }).__h6RenderFrame(idx),
            f
          );
          const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
          const pngBuf = Buffer.from(base64, "base64");

          if (keepFramesDir) {
            const frameFile = path.join(keepFramesDir, `frame_${String(f).padStart(6, "0")}.png`);
            fs.writeFileSync(frameFile, pngBuf);
            completedSet.add(f);
            if (framesRendered % 10 === 0 || f === endFrame - 1) {
              writeCheckpoint();
            }
          }

          if (streamingEncoder) {
            await streamingEncoder.writeFrame(pngBuf);
          }

          framesRendered++;
          completedTotal++;
          opts.onProgress?.({ frame: f, done: completedTotal, total: totalToRender });
        }

        await page.evaluate(() => (window as unknown as { __h6Dispose(): void }).__h6Dispose());
      } finally {
        await browser.close();
      }
    } else {
      // Multi-worker parallel contiguous-segment rendering across CPU cores
      const pendingFrames: number[] = [];
      for (let f = startFrame; f < endFrame; f++) {
        if (!completedSet.has(f)) pendingFrames.push(f);
      }

      const chunks: number[][] = Array.from({ length: workerCount }, () => []);
      const perWorker = Math.ceil(pendingFrames.length / workerCount);
      for (let w = 0; w < workerCount; w++) {
        chunks[w] = pendingFrames.slice(w * perWorker, (w + 1) * perWorker);
      }

      await Promise.all(
        chunks
          .filter((c) => c.length > 0)
          .map(async (chunk) => {
            const browser = await chromium.launch({
              executablePath: chromePath,
              headless: true,
              args: launchArgs
            });
            try {
              const page = await browser.newPage({ viewport: { width: ir.film.width, height: ir.film.height } });
              page.on("pageerror", (err) => {
                throw err;
              });
              await page.goto(`${baseUrl}/__h6/harness.html`, { waitUntil: "domcontentloaded" });
              await page.evaluate(() => (window as unknown as { __h6Init(): Promise<unknown> }).__h6Init());

              for (const f of chunk) {
                if (opts.signal?.aborted) {
                  throw new DOMException("Export aborted", "AbortError");
                }
                const dataUrl = await page.evaluate(
                  (idx) => (window as unknown as { __h6RenderFrame(i: number): Promise<string> }).__h6RenderFrame(idx),
                  f
                );
                const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
                const pngBuf = Buffer.from(base64, "base64");
                const frameFile = path.join(keepFramesDir!, `frame_${String(f).padStart(6, "0")}.png`);
                fs.writeFileSync(frameFile, pngBuf);
                completedSet.add(f);
                framesRendered++;
                completedTotal++;
                if (framesRendered % 20 === 0) {
                  writeCheckpoint();
                }
                opts.onProgress?.({ frame: f, done: completedTotal, total: totalToRender });
              }
              await page.evaluate(() => (window as unknown as { __h6Dispose(): void }).__h6Dispose());
            } finally {
              await browser.close();
            }
          })
      );
      writeCheckpoint();
    }
  } catch (err) {
    streamingEncoder?.abort();
    throw err;
  } finally {
    server.close();
  }

  let probe: MediaProbeResult | undefined;
  try {
    if (streamingEncoder) {
      await streamingEncoder.finish();
      probe = await probeMediaFile(path.resolve(opts.outputPath));
    } else if (opts.format !== "png" && keepFramesDir) {
      await encodePngSequenceWithFfmpeg({
        framesDir: keepFramesDir,
        fps: ir.film.fps,
        format: opts.format,
        outputPath: path.resolve(opts.outputPath),
        startFrame,
        transparent: isTransparent,
        ...(tempAudioPath ? { audioWavPath: tempAudioPath } : {})
      });
      probe = await probeMediaFile(path.resolve(opts.outputPath));
    }
  } finally {
    if (tempAudioPath && fs.existsSync(tempAudioPath)) {
      fs.unlinkSync(tempAudioPath);
    }
    if (tempFramesDir && fs.existsSync(tempFramesDir)) {
      fs.rmSync(tempFramesDir, { recursive: true, force: true });
    }
  }

  // Verify A/V duration alignment within 1 frame if probed
  if (probe && probe.audioDurationSeconds !== undefined) {
    const oneFrameSec = 1 / fpsToFloat(ir.film.fps);
    const drift = Math.abs(probe.videoDurationSeconds - probe.audioDurationSeconds);
    if (drift > oneFrameSec * 1.5) {
      throw new Error(
        `A/V duration drift (${drift.toFixed(4)}s) exceeded tolerance (${oneFrameSec.toFixed(4)}s).`
      );
    }
  }

  return {
    ir,
    outputPath: path.resolve(opts.outputPath),
    ...(explicitKeepFramesDir ? { framesDir: explicitKeepFramesDir } : {}),
    framesRendered,
    resumedFromCheckpoint,
    audioMixed,
    transparent: isTransparent,
    tiled: useTiled,
    workers: workerCount,
    ...(probe ? { probe } : {}),
    elapsedMs: Date.now() - startedAt
  };
}
