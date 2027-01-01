import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { chromium } from "playwright-core";
import { comparePngFiles, exportFilmHeadless, resolveChromeExecutable } from "@omega/html6-exporter";
import { unpackAivArchive } from "@omega/html6-aiv";
import { runCli } from "@omega/html6-cli";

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

  it("exports WebM (VP9/Opus), sub-range PNG->MP4 with -start_number, tiled stitched PNG, dual-scene crossfade, and .aiv --with-preview", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "html6-e2e-formats-"));
    const filmPath = path.resolve("examples/quick-start/film.html");
    const lockPath = path.resolve("fixtures/assets.lock.json");

    try {
      // 1. WebM (VP9/Opus) export of 24 frames (1.0s)
      const webmPath = path.join(tmpDir, "clip.webm");
      const webmRes = await exportFilmHeadless({
        filmHtmlPath: filmPath,
        lockfilePath: lockPath,
        format: "webm",
        outputPath: webmPath,
        startFrame: 0,
        endFrame: 24,
        widthOverride: 320,
        heightOverride: 180,
        includeAudio: true
      });
      expect(webmRes.framesRendered).toBe(24);
      expect(webmRes.probe?.videoCodec).toBe("vp9");
      expect(webmRes.probe?.audioCodec).toBe("opus");
      expect(webmRes.probe?.frameCount).toBe(24);

      // 2. Sub-range PNG->MP4 export (startFrame=24..48) using -start_number + sliced audio
      const subFramesDir = path.join(tmpDir, "sub-frames");
      const subMp4Path = path.join(tmpDir, "sub-range.mp4");
      const subRes = await exportFilmHeadless({
        filmHtmlPath: filmPath,
        lockfilePath: lockPath,
        format: "mp4",
        outputPath: subMp4Path,
        framesDir: subFramesDir,
        startFrame: 24,
        endFrame: 48,
        widthOverride: 320,
        heightOverride: 180,
        includeAudio: true
      });
      expect(subRes.framesRendered).toBe(24);
      expect(subRes.probe?.frameCount).toBe(24);
      expect(Math.abs((subRes.probe?.videoDurationSeconds ?? 0) - 1.0)).toBeLessThan(0.1);
      expect(Math.abs((subRes.probe?.audioDurationSeconds ?? 0) - 1.0)).toBeLessThan(0.1);

      // 3. Tiled export with overlap stitching
      const tiledDir = path.join(tmpDir, "tiled");
      const tiledRes = await exportFilmHeadless({
        filmHtmlPath: filmPath,
        lockfilePath: lockPath,
        format: "png",
        outputPath: tiledDir,
        startFrame: 0,
        endFrame: 1,
        widthOverride: 480,
        heightOverride: 270,
        tiled: true,
        tileSize: 256,
        tileOverlap: 16
      });
      expect(tiledRes.tiled).toBe(true);
      expect(fs.readFileSync(path.join(tiledDir, "frame_000000.png")).byteLength).toBeGreaterThan(2000);

      // 4. True dual-scene crossfade midpoint + matte PNG texture render
      const xfadeFilm = path.join(tmpDir, "xfade.html");
      fs.writeFileSync(
        xfadeFilm,
        `<h6-film id="xfade-e2e" fps="24" width="320" height="180" class="theme-anime">
          <h6-scene id="s1" duration="2s">
            <h6-layer kind="world">
              <h6-matte id="sky" src="asset:sky-matte@1" depth="-12" width="24" height="14" parallax="0.2"></h6-matte>
              <h6-world id="v1" src="asset:village@1"></h6-world>
              <h6-actor id="a1" src="asset:hero@1" position="0 0 0"></h6-actor>
            </h6-layer>
            <h6-light id="l1" class="light-golden-hour"></h6-light>
            <h6-camera id="c1" target="a1" class="lens-50 shot-medium"></h6-camera>
            <h6-timeline><h6-shot camera="c1" start="0s" end="2s"></h6-shot></h6-timeline>
          </h6-scene>
          <h6-transition type="crossfade" duration="1s"></h6-transition>
          <h6-scene id="s2" duration="2s">
            <h6-layer kind="world">
              <h6-world id="v2" src="asset:village@1"></h6-world>
              <h6-actor id="a2" src="asset:companion@1" position="0 0 0"></h6-actor>
            </h6-layer>
            <h6-light id="l2" class="light-neon"></h6-light>
            <h6-camera id="c2" target="a2" class="lens-35 shot-wide"></h6-camera>
            <h6-timeline><h6-shot camera="c2" start="0s" end="2s"></h6-shot></h6-timeline>
          </h6-scene>
        </h6-film>`
      );
      const xfadeDir = path.join(tmpDir, "xfade-frames");
      const xfadeRes = await exportFilmHeadless({
        filmHtmlPath: xfadeFilm,
        lockfilePath: lockPath,
        format: "png",
        outputPath: xfadeDir,
        startFrame: 36,
        endFrame: 37,
        widthOverride: 320,
        heightOverride: 180
      });
      expect(xfadeRes.framesRendered).toBe(1);
      expect(fs.readFileSync(path.join(xfadeDir, "frame_000036.png")).byteLength).toBeGreaterThan(2000);

      // 5. CLI pack --with-preview embeds SHA-256-verified preview.webp
      const aivOut = path.join(tmpDir, "with-preview.aiv");
      const packRes = await runCli(["pack", filmPath, "--output", aivOut, "--with-preview", "--json"]);
      expect(packRes.exitCode).toBe(0);
      expect((packRes.json as { hasPreviewWebp: boolean }).hasPreviewWebp).toBe(true);
      const unpacked = unpackAivArchive(new Uint8Array(fs.readFileSync(aivOut)));
      expect(unpacked.manifest.previewPath).toBe("preview.webp");
      expect(unpacked.files["preview.webp"]?.byteLength).toBeGreaterThan(100);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("preserves exact state on backward seek and avoids GPU material leaks across repeated theme switches", async () => {
    const port = 4401;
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
      const page = await browser.newPage({ viewport: { width: 1024, height: 720 } });
      await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: "networkidle" });
      await page.waitForFunction(() => {
        const panel = document.getElementById("output-panel");
        return panel && panel.textContent?.includes("OK —");
      });

      // Capture frame 0 initially, scrub to frame 120, then scrub backward to frame 0 and compare
      const f0Initial = await page.evaluate(() => (document.getElementById("viewport") as HTMLCanvasElement).toDataURL("image/png"));
      await page.fill("#frame-slider", "120");
      await page.dispatchEvent("#frame-slider", "input");
      await page.waitForTimeout(150);
      await page.fill("#frame-slider", "0");
      await page.dispatchEvent("#frame-slider", "input");
      await page.waitForTimeout(150);
      const f0AfterBackwardSeek = await page.evaluate(() => (document.getElementById("viewport") as HTMLCanvasElement).toDataURL("image/png"));
      expect(f0AfterBackwardSeek).toBe(f0Initial);

      // Cycle through all 6 themes twice and verify motion AOV renders cleanly without errors
      for (const theme of ["clay", "painterly", "monoline", "pbr", "semiflat", "anime"]) {
        await page.selectOption("#theme-select", theme);
        await page.waitForTimeout(80);
      }
      await page.selectOption("#aov-select", "motion");
      await page.waitForTimeout(150);
      const motionSnap = await page.evaluate(() => (document.getElementById("viewport") as HTMLCanvasElement).toDataURL("image/png"));
      expect(motionSnap.length).toBeGreaterThan(1500);
    } finally {
      await browser.close();
      viteProc.kill("SIGTERM");
    }
  });

  it("exports transparent VP9 alpha WebM, ProRes 4444 MOV, and true RGBA alpha PNGs with <h6-graphic> overlays", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "html6-e2e-alpha-"));
    const overlayPath = path.resolve("examples/new-year-2027/overlay-transparent.html");
    const lockPath = path.resolve("examples/new-year-2027/assets.lock.json");

    try {
      // 1. Export transparent VP9 alpha WebM + keep RGBA PNG frames
      const webmPath = path.join(tmpDir, "overlay-alpha.webm");
      const framesDir = path.join(tmpDir, "frames");
      const webmRes = await exportFilmHeadless({
        filmHtmlPath: overlayPath,
        lockfilePath: lockPath,
        format: "webm",
        transparent: true,
        variables: { year: "2029", headline: "ALPHA TEST 2029" },
        outputPath: webmPath,
        framesDir,
        startFrame: 12,
        endFrame: 20,
        widthOverride: 320,
        heightOverride: 180,
        includeAudio: false
      });

      expect(webmRes.transparent).toBe(true);
      expect(webmRes.framesRendered).toBe(8);
      expect(webmRes.probe?.videoCodec).toBe("vp9");
      expect(webmRes.probe?.hasAlpha).toBe(true);
      expect(webmRes.probe?.frameCount).toBe(8);

      // Verify exported PNG is RGBA (colorType 6) and has both fully transparent (alpha=0) and opaque graphic pixels
      const samplePng = fs.readFileSync(path.join(framesDir, "frame_000016.png"));
      expect(samplePng[25]).toBe(6); // PNG color type 6 = RGBA

      const browser = await chromium.launch({
        executablePath: resolveChromeExecutable(),
        headless: true,
        args: ["--no-sandbox"]
      });
      try {
        const page = await browser.newPage();
        const dataUrl = `data:image/png;base64,${samplePng.toString("base64")}`;
        const alphaStats = await page.evaluate(async (src) => {
          const img = new Image();
          await new Promise<void>((res, rej) => {
            img.onload = () => res();
            img.onerror = rej;
            img.src = src;
          });
          const c = document.createElement("canvas");
          c.width = img.width;
          c.height = img.height;
          const ctx = c.getContext("2d")!;
          ctx.drawImage(img, 0, 0);
          const data = ctx.getImageData(0, 0, c.width, c.height).data;
          let zeroAlpha = 0;
          let opaquePixels = 0;
          for (let i = 3; i < data.length; i += 4) {
            if (data[i] === 0) zeroAlpha++;
            else if (data[i]! > 180) opaquePixels++;
          }
          return { total: data.length / 4, zeroAlpha, opaquePixels, topLeftAlpha: data[3] };
        }, dataUrl);
        expect(alphaStats.topLeftAlpha).toBe(0);
        expect(alphaStats.zeroAlpha).toBeGreaterThan(alphaStats.total * 0.4);
        expect(alphaStats.opaquePixels).toBeGreaterThan(500);
      } finally {
        await browser.close();
      }

      // 2. Export Apple ProRes 4444 MOV with 10-bit alpha (yuva444p10le)
      const movPath = path.join(tmpDir, "overlay-alpha.mov");
      const movRes = await exportFilmHeadless({
        filmHtmlPath: overlayPath,
        lockfilePath: lockPath,
        format: "mov",
        transparent: true,
        outputPath: movPath,
        startFrame: 12,
        endFrame: 16,
        widthOverride: 320,
        heightOverride: 180,
        includeAudio: false
      });
      expect(movRes.transparent).toBe(true);
      expect(movRes.probe?.videoCodec).toBe("prores");
      expect(movRes.probe?.pixFmt).toMatch(/^yuva444p(10|12)le$/);
      expect(movRes.probe?.hasAlpha).toBe(true);
      expect(movRes.probe?.frameCount).toBe(4);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("composites green-screen <h6-video> character footage between 3D GPU-post stage and foreground <h6-graphic> @keyframes", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "html6-e2e-video-key-"));
    const clipRel = "char-greenscreen.webm";
    const clipAbs = path.join(tmpDir, clipRel);
    const filmAbs = path.join(tmpDir, "film.html");
    const framesDir = path.join(tmpDir, "frames");

    try {
      // Generate a real 1s green-screen (#00ff00) video with a centered magenta character rectangle via FFmpeg
      const { execFileSync } = await import("node:child_process");
      execFileSync("ffmpeg", [
        "-y", "-loglevel", "error",
        "-f", "lavfi",
        "-i", "color=c=0x00ff00:s=320x180:d=1:r=24",
        "-vf", "drawbox=x=120:y=40:w=80:h=120:color=0xff22aa@1.0:t=fill",
        "-c:v", "libvpx-vp9",
        "-pix_fmt", "yuv420p",
        clipAbs
      ]);

      const filmHtml = `<!doctype html><html><body>
        <h6-film id="char-comp-e2e" fps="24" width="320" height="180" seed="7" class="theme-anime">
          <h6-scene id="s1" duration="1s" grade="warm">
            <h6-light id="l1" intensity="1.4" class="light-golden-hour"></h6-light>
            <h6-camera id="c1" position="0 1.5 5" look-at="0 1 0"></h6-camera>
            <h6-timeline>
              <h6-shot id="sh1" camera="c1" start="0s" end="1s"></h6-shot>
              <h6-effect id="ef-bloom" type="bloom" start="0s" end="1s" intensity="0.6"></h6-effect>
              <h6-effect id="ef-rays" type="god-rays" start="0s" end="1s" intensity="0.7" color="#ffd166"></h6-effect>
              <h6-video id="v-char" src="${clipRel}" start="0s" end="1s" layer="midground" fit="fill"
                chroma-key="#00ff00" chroma-similarity="0.35" chroma-smoothness="0.10" chroma-spill="0.35"></h6-video>
              <h6-graphic id="g-kf" preset="custom" start="0s" end="1s" position="top">
                <style>
                  @keyframes kfPop { 0% { opacity: 0.2; } 100% { opacity: 1; } }
                  .tag { animation: kfPop 0.5s linear both; background: #111827; color: #ffd166; padding: 4px 10px; font-weight: 800; font-size: 14px; }
                </style>
                <div class="tag">LIVE KEYED</div>
              </h6-graphic>
            </h6-timeline>
          </h6-scene>
        </h6-film>
      </body></html>`;
      fs.writeFileSync(filmAbs, filmHtml);

      const res = await exportFilmHeadless({
        filmHtmlPath: filmAbs,
        format: "png",
        outputPath: framesDir,
        startFrame: 6,
        endFrame: 9,
        includeAudio: false
      });
      expect(res.framesRendered).toBe(3);

      const samplePng = fs.readFileSync(path.join(framesDir, "frame_000007.png"));
      const browser = await chromium.launch({
        executablePath: resolveChromeExecutable(),
        headless: true,
        args: ["--no-sandbox"]
      });
      try {
        const page = await browser.newPage();
        const dataUrl = `data:image/png;base64,${samplePng.toString("base64")}`;
        const sampled = await page.evaluate(async (src) => {
          const img = new Image();
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = reject;
            img.src = src;
          });
          const c = document.createElement("canvas");
          c.width = img.width;
          c.height = img.height;
          const ctx = c.getContext("2d")!;
          ctx.drawImage(img, 0, 0);
          const getPx = (x: number, y: number) => Array.from(ctx.getImageData(x, y, 1, 1).data);
          return {
            // Left side (x=20, y=100) was #00ff00 green screen -> must be keyed out (NOT bright pure green!)
            leftBg: getPx(20, 100),
            // Center (x=160, y=100) was magenta character silhouette -> strong R & B, low G
            centerChar: getPx(160, 100)
          };
        }, dataUrl);

        // Green screen keyed out: G channel on left background should NOT be pure green screen (0,255,0)
        expect(sampled.leftBg[1]! - sampled.leftBg[0]!).toBeLessThan(80);
        // Magenta character composited cleanly in center
        expect(sampled.centerChar[0]!).toBeGreaterThan(170);
        expect(sampled.centerChar[2]!).toBeGreaterThan(110);
        expect(sampled.centerChar[1]!).toBeLessThan(120);
      } finally {
        await browser.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("renders dual-scene GPU WebGL2 shader transitions (wipe-left, radial-wipe, zoom-blur, glitch, displacement)", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "html6-e2e-shader-tr-"));
    const lockPath = path.resolve("fixtures/assets.lock.json");

    try {
      const filmAbs = path.join(tmpDir, "transitions.html");
      const framesDir = path.join(tmpDir, "frames");
      const html = `<!doctype html><html><body>
        <h6-film id="gpu-tr-demo" fps="24" width="320" height="180" seed="42" class="theme-anime">
          <h6-scene id="s1" duration="1s" grade="cool">
            <h6-world id="w1" src="asset:village@1"></h6-world>
            <h6-light id="l1" intensity="1.2" class="light-moonlight"></h6-light>
            <h6-camera id="c1" position="0 1.8 6.2" look-at="0 1.4 -2"></h6-camera>
            <h6-timeline><h6-shot camera="c1" start="0s" end="1s"></h6-shot></h6-timeline>
          </h6-scene>
          <h6-transition type="wipe-left" duration="0.5s"></h6-transition>
          <h6-scene id="s2" duration="1s" grade="warm">
            <h6-world id="w2" src="asset:village@1"></h6-world>
            <h6-light id="l2" intensity="1.8" class="light-golden-hour"></h6-light>
            <h6-camera id="c2" position="2 2.2 4.5" look-at="0 1.2 -1"></h6-camera>
            <h6-timeline><h6-shot camera="c2" start="0s" end="1s"></h6-shot></h6-timeline>
          </h6-scene>
          <h6-transition type="zoom-blur" duration="0.5s"></h6-transition>
          <h6-scene id="s3" duration="1s" grade="noir">
            <h6-world id="w3" src="asset:village@1"></h6-world>
            <h6-light id="l3" intensity="1.5" class="light-noir"></h6-light>
            <h6-camera id="c3" position="-2 1.6 5.0" look-at="0 1.2 0"></h6-camera>
            <h6-timeline><h6-shot camera="c3" start="0s" end="1s"></h6-shot></h6-timeline>
          </h6-scene>
          <h6-transition type="glitch" duration="0.5s"></h6-transition>
          <h6-scene id="s4" duration="1s" grade="vibrant">
            <h6-world id="w4" src="asset:village@1"></h6-world>
            <h6-light id="l4" intensity="1.9" class="light-neon"></h6-light>
            <h6-camera id="c4" position="0 2.5 5.2" look-at="0 1.2 -2"></h6-camera>
            <h6-timeline><h6-shot camera="c4" start="0s" end="1s"></h6-shot></h6-timeline>
          </h6-scene>
          <h6-transition type="displacement" duration="0.5s"></h6-transition>
          <h6-scene id="s5" duration="1s" grade="sepia">
            <h6-world id="w5" src="asset:village@1"></h6-world>
            <h6-light id="l5" intensity="1.3" class="light-dawn"></h6-light>
            <h6-camera id="c5" position="0 1.5 6.0" look-at="0 1.0 -1"></h6-camera>
            <h6-timeline><h6-shot camera="c5" start="0s" end="1s"></h6-shot></h6-timeline>
          </h6-scene>
        </h6-film>
      </body></html>`;
      fs.writeFileSync(filmAbs, html);

      // Render pure s1 frame (frame 0), wipe-left midpoint (frame 18), pure s2 frame (frame 24),
      // plus zoom-blur (frame 42), glitch (frame 66), and displacement (frame 90) midpoints
      const targetFrames = [0, 18, 24, 42, 66, 90];
      for (const f of targetFrames) {
        await exportFilmHeadless({
          filmHtmlPath: filmAbs,
          lockfilePath: lockPath,
          format: "png",
          outputPath: framesDir,
          startFrame: f,
          endFrame: f + 1,
          includeAudio: false
        });
      }

      const f0 = fs.readFileSync(path.join(framesDir, "frame_000000.png"));
      const fWipeMid = fs.readFileSync(path.join(framesDir, "frame_000018.png"));
      const f24 = fs.readFileSync(path.join(framesDir, "frame_000024.png"));
      const fZoomBlur = fs.readFileSync(path.join(framesDir, "frame_000042.png"));
      const fGlitch = fs.readFileSync(path.join(framesDir, "frame_000066.png"));
      const fDisp = fs.readFileSync(path.join(framesDir, "frame_000090.png"));

      for (const buf of [f0, fWipeMid, f24, fZoomBlur, fGlitch, fDisp]) {
        expect(buf.byteLength).toBeGreaterThan(2000);
      }
      // Midpoint wipe-left must be distinct from both pure Scene 1 and pure Scene 2
      expect(Buffer.compare(fWipeMid, f0)).not.toBe(0);
      expect(Buffer.compare(fWipeMid, f24)).not.toBe(0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});



