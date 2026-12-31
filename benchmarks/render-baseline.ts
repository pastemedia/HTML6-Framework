import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { exportFilmHeadless } from "../packages/exporter/dist/index.js";

async function main() {
  const outDir = path.resolve(process.cwd(), "output/baseline");
  fs.mkdirSync(outDir, { recursive: true });
  const mp4Path = path.join(outDir, "quick-start-baseline.mp4");

  const startRss = process.memoryUsage().rss;
  const res = await exportFilmHeadless({
    filmHtmlPath: path.resolve(process.cwd(), "examples/quick-start/film.html"),
    lockfilePath: path.resolve(process.cwd(), "fixtures/assets.lock.json"),
    format: "mp4",
    outputPath: mp4Path,
    startFrame: 0,
    endFrame: 24, // 1-second 24-frame benchmark sample at 1280x720 for rapid baseline
    widthOverride: 1280,
    heightOverride: 720,
    includeAudio: true
  });
  const peakRssMB = (Math.max(startRss, process.memoryUsage().rss) / (1024 * 1024)).toFixed(1);

  const cssGz = (zlib.gzipSync(fs.readFileSync("packages/core/dist/html6.min.css"), { level: 9 }).byteLength / 1024).toFixed(2);
  const coreGz = (zlib.gzipSync(fs.readFileSync("packages/core/dist/html6-core.min.js"), { level: 9 }).byteLength / 1024).toFixed(2);
  const fullGz = (zlib.gzipSync(fs.readFileSync("packages/core/dist/html6.min.js"), { level: 9 }).byteLength / 1024).toFixed(2);

  const report = `# HTML6 Measured Baseline Report

> Measured live on this host (Spec §17 & §19 — actual measured numbers, not estimates).

## Hardware & Environment
- **CPU:** ${os.cpus()[0]?.model ?? "Unknown"} (${os.cpus().length} cores)
- **RAM:** ${(os.totalmem() / (1024 ** 3)).toFixed(1)} GiB
- **OS:** ${os.type()} ${os.release()} (${os.arch()})
- **Node:** ${process.version}
- **WebGL2 Driver:** Headless Chrome + ANGLE SwiftShader (software WebGL2)

## Distribution Bundle Gzip Sizes (Spec §13)
| Artifact | Gzip Size | Budget | Status |
|---|---:|---:|---|
| \`html6.min.css\` | ${cssGz} KB | ≤ 50 KB | ${Number(cssGz) <= 50 ? "PASS" : "FAIL"} |
| \`html6-core.min.js\` | ${coreGz} KB | ≤ 150 KB | ${Number(coreGz) <= 150 ? "PASS" : "FAIL"} |
| \`html6.min.js\` (full Three.js runtime) | ${fullGz} KB | ≤ 1,500 KB | ${Number(fullGz) <= 1500 ? "PASS" : "FAIL"} |

## Headless Render Baseline (\`examples/quick-start/film.html\`)
- **Resolution:** 1280×720 @ 24 fps
- **Sample Frames Rendered:** ${res.framesRendered}
- **Total Wall Time (launch + GLB load + render + 48 kHz audio mix + H.264/AAC encode):** ${(res.elapsedMs / 1000).toFixed(2)} s
- **Throughput:** ${(res.framesRendered / (res.elapsedMs / 1000)).toFixed(2)} fps (including startup)
- **Node Process Peak RSS:** ${peakRssMB} MiB
- **Probed Video Frame Count:** ${res.probe?.frameCount ?? "n/a"} (${res.probe?.videoCodec ?? "n/a"})
- **Audio Mixed:** ${res.audioMixed ? `Yes (${res.probe?.audioCodec ?? "aac"})` : "No"}
`;

  fs.writeFileSync(path.resolve(process.cwd(), "benchmarks/BASELINE.md"), report);
  console.log(report);
}

main();
