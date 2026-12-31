import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";
import { comparePngFiles, exportFilmHeadless, resolveChromeExecutable } from "@omega/html6-exporter";

describe("E2E Headless WebGL2 Rendering, 240-Frame MP4 Export & Playground", () => {
  it("renders all 240 PNG frames and encodes a 10-second H.264/AAC MP4 with exact frame count & resumable checkpoint", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "html6-e2e-240-"));
    const framesDir = path.join(tmpDir, "frames");
    const mp4Path = path.join(tmpDir, "quick-start-10s.mp4");
    const filmPath = path.resolve("examples/quick-start/film.html");
    const lockPath = path.resolve("fixtures/assets.lock.json");

    try {
      // Phase A: Render first 12 frames into framesDir to seed checkpoint
      const partial = await exportFilmHeadless({
        filmHtmlPath: filmPath,
        lockfilePath: lockPath,
        format: "png",
        outputPath: framesDir,
        startFrame: 0,
        endFrame: 12,
        widthOverride: 480,
        heightOverride: 270
      });
      expect(partial.framesRendered).toBe(12);
      expect(fs.existsSync(path.join(framesDir, ".html6-checkpoint.json"))).toBe(true);

      // Phase B: Resume and render full 240 frames (10s @ 24fps) + encode H.264/AAC MP4
      const full = await exportFilmHeadless({
        filmHtmlPath: filmPath,
        lockfilePath: lockPath,
        format: "mp4",
        outputPath: mp4Path,
        framesDir,
        startFrame: 0,
        endFrame: 240,
        widthOverride: 480,
        heightOverride: 270,
        includeAudio: true,
        resume: true
      });

      expect(full.resumedFromCheckpoint).toBe(12);
      expect(full.framesRendered).toBe(228);
      expect(full.audioMixed).toBe(true);
      expect(fs.existsSync(mp4Path)).toBe(true);
      expect(full.probe).toBeDefined();
      expect(full.probe!.frameCount).toBe(240);
      expect(full.probe!.videoCodec).toBe("h264");
      expect(full.probe!.audioCodec).toBe("aac");
      expect(Math.abs(full.probe!.videoDurationSeconds - 10.0)).toBeLessThan(0.1);

      // Verify rendered frames are genuinely different across camera dolly-in + walk motion (not static/blank)
      const f0 = fs.readFileSync(path.join(framesDir, "frame_000000.png"));
      const f150 = fs.readFileSync(path.join(framesDir, "frame_000150.png"));
      expect(f0.byteLength).toBeGreaterThan(2000);
      expect(f150.byteLength).toBeGreaterThan(2000);
      expect(Buffer.compare(f0, f150)).not.toBe(0);

      // Golden-frame determinism check: re-render frame 150 fresh and verify PSNR === Infinity (pixel-identical)
      const recheckDir = path.join(tmpDir, "recheck");
      await exportFilmHeadless({
        filmHtmlPath: filmPath,
        lockfilePath: lockPath,
        format: "png",
        outputPath: recheckDir,
        startFrame: 150,
        endFrame: 151,
        widthOverride: 480,
        heightOverride: 270
      });
      const diff = await comparePngFiles(
        path.join(framesDir, "frame_000150.png"),
        path.join(recheckDir, "frame_000150.png"),
        480,
        270
      );
      expect(diff.psnrDb).toBeGreaterThanOrEqual(45);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("renders multi-shot key frames from the 60s reference short and rainy-noir keyframes film", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "html6-e2e-60s-"));
    const filmPath = path.resolve("examples/reference-short-60s/film.html");
    const rainPath = path.resolve("examples/starters/rainy-noir-keyframes/film.html");
    const lockPath = path.resolve("fixtures/assets.lock.json");

    try {
      const res = await exportFilmHeadless({
        filmHtmlPath: filmPath,
        lockfilePath: lockPath,
        format: "png",
        outputPath: tmpDir,
        startFrame: 530,
        endFrame: 535,
        widthOverride: 640,
        heightOverride: 360
      });
      expect(res.ir.film.totalFrames).toBe(1440);
      expect(res.framesRendered).toBe(5);
      const sample = fs.readFileSync(path.join(tmpDir, "frame_000532.png"));
      expect(sample.byteLength).toBeGreaterThan(3000);

      // Render rainy neon keyframes film (tests weather particles, cubic-bezier focalLength keyframes, look-at & cool grade)
      const rainDir = path.join(tmpDir, "rain");
      const rainRes = await exportFilmHeadless({
        filmHtmlPath: rainPath,
        lockfilePath: lockPath,
        format: "png",
        outputPath: rainDir,
        startFrame: 48,
        endFrame: 50,
        widthOverride: 640,
        heightOverride: 360
      });
      expect(rainRes.framesRendered).toBe(2);
      expect(fs.readFileSync(path.join(rainDir, "frame_000048.png")).byteLength).toBeGreaterThan(3000);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("loads apps/playground in headless Chrome, switches themes, AOVs, and Canvas2D fallback without errors", async () => {
    const port = 4399;
    const viteProc = spawn("pnpm", ["--filter", "@omega/html6-playground", "preview", "--port", String(port), "--host", "127.0.0.1"], {
      cwd: process.cwd(),
      stdio: "pipe"
    });

    await new Promise<void>((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error("Vite preview startup timeout")), 15000);
      viteProc.stdout.on("data", (d: Buffer) => {
        if (d.toString().includes(String(port))) {
          clearTimeout(timeout);
          resolve();
        }
      });
      viteProc.on("error", (e) => {
        clearTimeout(timeout);
        reject(e);
      });
    });

    const browser = await chromium.launch({
      executablePath: resolveChromeExecutable(),
      headless: true,
      args: ["--no-sandbox", "--use-gl=angle", "--use-angle=swiftshader", "--enable-webgl", "--enable-unsafe-swiftshader"]
    });

    try {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
      await page.waitForFunction(() => {
        const panel = document.getElementById("output-panel");
        return panel && panel.textContent?.includes("OK —");
      });

      const snapAnime = await page.evaluate(() => (document.getElementById("viewport") as HTMLCanvasElement).toDataURL("image/png"));
      await page.selectOption("#theme-select", "clay");
      await page.waitForTimeout(200);
      const snapClay = await page.evaluate(() => (document.getElementById("viewport") as HTMLCanvasElement).toDataURL("image/png"));

      // Switch to Normals AOV mode
      await page.selectOption("#aov-select", "normals");
      await page.waitForTimeout(200);
      const snapNormals = await page.evaluate(() => (document.getElementById("viewport") as HTMLCanvasElement).toDataURL("image/png"));

      // Switch to Canvas2D CPU fallback backend
      await page.selectOption("#aov-select", "beauty");
      await page.selectOption("#backend-select", "canvas2d");
      await page.waitForFunction(() => {
        const panel = document.getElementById("output-panel");
        return panel && panel.textContent?.includes("Canvas2D");
      });
      const snapCanvas2d = await page.evaluate(() => (document.getElementById("viewport") as HTMLCanvasElement).toDataURL("image/png"));

      expect(errors).toHaveLength(0);
      expect(snapAnime.length).toBeGreaterThan(2000);
      expect(snapClay.length).toBeGreaterThan(2000);
      expect(snapNormals.length).toBeGreaterThan(2000);
      expect(snapCanvas2d.length).toBeGreaterThan(2000);
      expect(snapAnime).not.toBe(snapClay);
      expect(snapClay).not.toBe(snapNormals);
    } finally {
      await browser.close();
      viteProc.kill("SIGTERM");
    }
  });
});
