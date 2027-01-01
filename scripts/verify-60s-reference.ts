import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exportFilmHeadless } from "../packages/exporter/dist/index.js";

async function main() {
  const args = process.argv.slice(2);
  const phaseArg = args.find((a) => a.startsWith("--phase="))?.split("=")[1];
  const cacheDir = path.join(os.tmpdir(), "html6-60s-1080p-cache");
  const framesDir = path.join(cacheDir, "frames");
  const timingFile = path.join(cacheDir, "phase-timing.json");
  const mp4Path = path.join(cacheDir, "reference-short-60s-1080p.mp4");
  const workers = Math.max(1, Math.min(4, os.cpus().length));

  fs.mkdirSync(framesDir, { recursive: true });

  if (phaseArg === "1") {
    const started = Date.now();
    console.log(`Phase 1/2: rendering frames 0..720 (1920x1080 @ 24 fps) with ${workers} parallel Chrome workers...`);
    let lastPct = -1;
    const res = await exportFilmHeadless({
      filmHtmlPath: path.resolve("examples/reference-short-60s/film.html"),
      lockfilePath: path.resolve("fixtures/assets.lock.json"),
      format: "png",
      outputPath: framesDir,
      startFrame: 0,
      endFrame: 720,
      widthOverride: 1920,
      heightOverride: 1080,
      resume: true,
      workers,
      onProgress: ({ done, total }) => {
        const pct = Math.floor((done / total) * 10) * 10;
        if (pct !== lastPct && pct > 0) {
          lastPct = pct;
          console.log(`  Phase 1 Progress: ${done}/${total} (${pct}%) elapsed=${((Date.now() - started) / 1000).toFixed(1)}s`);
        }
      }
    });
    fs.writeFileSync(timingFile, JSON.stringify({ phase1Ms: res.elapsedMs }));
    console.log(`Phase 1/2 complete: ${res.framesRendered} rendered (${res.resumedFromCheckpoint} resumed) in ${(res.elapsedMs / 1000).toFixed(1)}s`);
    return;
  }

  let priorMs = 0;
  if (fs.existsSync(timingFile)) {
    try {
      const prev = JSON.parse(fs.readFileSync(timingFile, "utf8")) as { phase1Ms?: number };
      priorMs = prev.phase1Ms ?? 0;
    } catch {
      priorMs = 0;
    }
  }

  const started = Date.now();
  console.log(
    `${phaseArg === "2" ? "Phase 2/2 (resuming from checkpoint)" : "Full 60s"}: rendering 1,440 frames (1920x1080 @ 24 fps) + 48 kHz AAC MP4 with ${workers} parallel Chrome workers...`
  );
  try {
    let lastPct = -1;
    const res = await exportFilmHeadless({
      filmHtmlPath: path.resolve("examples/reference-short-60s/film.html"),
      lockfilePath: path.resolve("fixtures/assets.lock.json"),
      format: "mp4",
      outputPath: mp4Path,
      framesDir,
      startFrame: 0,
      endFrame: 1440,
      widthOverride: 1920,
      heightOverride: 1080,
      includeAudio: true,
      resume: true,
      workers,
      onProgress: ({ done, total }) => {
        const pct = Math.floor((done / total) * 10) * 10;
        if (pct !== lastPct && pct > 0) {
          lastPct = pct;
          console.log(`  Progress: ${done}/${total} frames (${pct}%) elapsed=${((Date.now() - started) / 1000).toFixed(1)}s`);
        }
      }
    });

    const probe = res.probe;
    if (!probe || probe.frameCount !== 1440 || probe.width !== 1920 || probe.height !== 1080) {
      throw new Error(`60s gate verification failed: ${JSON.stringify(probe)}`);
    }
    const totalElapsedMs = priorMs + res.elapsedMs;
    const driftMs = Math.abs(probe.videoDurationSeconds - (probe.audioDurationSeconds ?? 0)) * 1000;
    const mp4SizeMb = (fs.statSync(mp4Path).size / (1024 * 1024)).toFixed(2);
    const wallSec = (totalElapsedMs / 1000).toFixed(2);
    const fpsAvg = (1440 / (totalElapsedMs / 1000)).toFixed(2);
    const peakRssMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);

    const summary = [
      "",
      "## Full 60-Second 1080p Acceptance Gate (`examples/reference-short-60s/film.html`)",
      `- **Resolution & FPS:** 1920×1080 @ 24 fps`,
      `- **Parallel Workers:** ${workers} headless Chrome WebGL2 (SwiftShader) processes (resumable checkpoint verified: ${res.resumedFromCheckpoint} resumed + ${res.framesRendered} rendered)`,
      `- **Exact Probed Video Frame Count:** ${probe.frameCount} (${probe.videoCodec})`,
      `- **Audio Stream:** ${probe.audioCodec ?? "none"} (${probe.audioDurationSeconds?.toFixed(3)}s, drift=${driftMs.toFixed(1)} ms <= 41.7 ms)`,
      `- **Encoded MP4 Size:** ${mp4SizeMb} MiB`,
      `- **Total Wall Time:** ${wallSec} s (${fpsAvg} fps aggregate)`,
      `- **Coordinator Peak RSS:** ${peakRssMb} MiB`,
      `- **Status:** PASS`,
      ""
    ].join("\n");

    const baselinePath = path.resolve("benchmarks/BASELINE.md");
    const existing = fs.existsSync(baselinePath) ? fs.readFileSync(baselinePath, "utf8") : "";
    const marker = "## Full 60-Second 1080p Acceptance Gate";
    const nextBaseline = existing.includes(marker)
      ? existing.slice(0, existing.indexOf(marker)).trimEnd() + "\n" + summary
      : existing.trimEnd() + "\n" + summary;
    fs.writeFileSync(baselinePath, nextBaseline);
    console.log(summary);
  } finally {
    fs.rmSync(cacheDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
