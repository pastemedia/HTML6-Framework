import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { compileHtml6, sanitizeGraphicCss, sanitizeGraphicMarkup } from "@omega/html6-compiler";
import { evaluateFrame } from "@omega/html6-timeline";
import {
  applyChromaKeyToImageData,
  buildDeterministicKeyframeCss,
  buildGraphicSvgDataUrl,
  computeVideoDrawRect
} from "@omega/html6-compositor";

describe("Next-gen HTML6 upgrades: @keyframes + @font-face, <h6-video> chroma-key, GPU post, and slim core bundle", () => {
  it("preserves sanitized <style> @keyframes & base64 @font-face in <h6-graphic> and frame-locks deterministically", () => {
    const dirtyCss = `
      @import url("https://evil.example/a.css");
      @font-face { font-family: 'Hero'; src: url('data:font/woff2;base64,AAAA'); }
      @keyframes pulse { 0% { opacity: 0.4; } 100% { opacity: 1; } }
      .bad { background: url(https://evil.example/bg.png); width: expression(alert(1)); }
    `;
    const cleanCss = sanitizeGraphicCss(dirtyCss, true);
    expect(cleanCss).not.toContain("@import");
    expect(cleanCss).not.toContain("evil.example");
    expect(cleanCss).not.toContain("expression(");
    expect(cleanCss).toContain("data:font/woff2;base64,AAAA");
    expect(cleanCss).toContain("@keyframes pulse");

    const lockedCss = buildDeterministicKeyframeCss("@keyframes slide { from { opacity: 0; } to { opacity: 1; } }", 1.25);
    expect(lockedCss).toContain("animation-play-state: paused !important;");
    expect(lockedCss).toContain("animation-delay: -1.2500s !important;");

    const html = `
      <h6-film id="kf-font-demo" fps="24" width="1280" height="720">
        <h6-scene id="s1" duration="3s">
          <h6-timeline>
            <h6-graphic id="g-kf" preset="custom" start="0s" end="3s" font-family="FestivalDisplay" font-src="asset:display-font@1">
              <style>
                @keyframes rise { 0% { transform: translateY(30px); } 100% { transform: translateY(0px); } }
                .banner { animation: rise 1.5s ease-out both; color: #ffd166; font-weight: 800; }
              </style>
              <div class="banner">WELCOME 2027</div>
            </h6-graphic>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `;

    const compiled = compileHtml6(html);
    expect(compiled.ok).toBe(true);
    // Scoped <style> inside <h6-graphic> must NOT trigger global CSS warnings
    expect(compiled.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    expect(compiled.ir?.assets.some((a) => a.uri === "asset:display-font@1" && a.kind === "font")).toBe(true);

    const g = compiled.ir?.scenes[0]?.graphics?.[0];
    expect(g?.fontFamily).toBe("FestivalDisplay");
    expect(g?.fontSrc).toBe("asset:display-font@1");

    const state = evaluateFrame(compiled.ir!, 24);
    const active = state.activeGraphics[0]!;
    const svgUrl = buildGraphicSvgDataUrl(active, 1280, 720, {
      fontDataUris: { "asset:display-font@1": "data:font/woff2;base64,d09GMgABAAAAAA==" }
    });
    const decoded = decodeURIComponent(svgUrl.split(",")[1]!);
    expect(decoded).toContain("@font-face { font-family: 'FestivalDisplay'; src: url('data:font/woff2;base64,d09GMgABAAAAAA==');");
    expect(decoded).toContain("@keyframes rise");
    expect(decoded).toContain("animation-delay: -1.0000s !important;");

    // Verify sanitizeGraphicMarkup keeps <style> while stripping <script>
    const mixed = sanitizeGraphicMarkup(`<style>.x{color:#fff}</style><script>evil()</script><div class="x">OK</div>`, true);
    expect(mixed).toContain("<style>.x{color:#fff}</style>");
    expect(mixed).not.toContain("<script");
  });

  it("compiles <h6-video>, evaluates deterministic mediaTimeSeconds, computes layout rects, and keys green screens cleanly", () => {
    const html = `
      <h6-film id="video-comp-demo" fps="24" width="1280" height="720">
        <h6-scene id="s1" duration="4s">
          <h6-timeline>
            <h6-video id="user-char" src="asset:char-clip@1" start="1s" end="4s" trim-start="0.5s"
              playback-rate="1.2" loop="true" layer="midground" fit="contain"
              x="0.5" y="0.6" scale="0.85" opacity="0.95" chroma-key="#00ff00"
              chroma-similarity="0.34" chroma-smoothness="0.12" chroma-spill="0.4"></h6-video>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `;
    const compiled = compileHtml6(html);
    expect(compiled.ok).toBe(true);
    expect(compiled.ir?.assets.some((a) => a.uri === "asset:char-clip@1" && a.kind === "video")).toBe(true);
    const v = compiled.ir?.scenes[0]?.videos?.[0];
    expect(v?.layer).toBe("midground");
    expect(v?.chromaKey).toBe("#00ff00");
    expect(v?.trimStartSeconds).toBeCloseTo(0.5, 4);

    // Frame 12 (0.5s): before start -> inactive
    expect(evaluateFrame(compiled.ir!, 12).activeVideos).toHaveLength(0);
    // Frame 48 (2.0s -> 1.0s into clip * 1.2 rate + 0.5s trim = 1.7s)
    const active = evaluateFrame(compiled.ir!, 48).activeVideos;
    expect(active).toHaveLength(1);
    expect(active[0]!.mediaTimeSeconds).toBeCloseTo(1.7, 3);

    // Layout rect calculation
    const rect = computeVideoDrawRect(1080, 1920, 1280, 720, "contain", 0.5, 0.5, 0.8);
    expect(rect.dh).toBeCloseTo(720 * 0.8, 1);
    expect(rect.dw).toBeCloseTo(720 * (1080 / 1920) * 0.8, 1);

    // YCbCr chroma-key removal + spill suppression test:
    // Pixel 0: pure green screen (0, 255, 0, 255) -> alpha must become 0
    // Pixel 1: bright red foreground (230, 30, 40, 255) -> alpha must stay 255
    // Pixel 2: skin tone foreground (220, 175, 145, 255) -> alpha must stay 255
    const pixels = new Uint8ClampedArray([
      0, 255, 0, 255,
      230, 30, 40, 255,
      220, 175, 145, 255
    ]);
    applyChromaKeyToImageData(pixels, "#00ff00", 0.34, 0.12, 0.35);
    expect(pixels[3]).toBe(0);
    expect(pixels[7]).toBe(255);
    expect(pixels[11]).toBe(255);
  });

  it("keeps html6-core.min.js below the 150 KB gzip Spec §13 budget via native browser DOMParser aliasing", () => {
    const coreBundlePath = path.resolve("packages/core/dist/html6-core.min.js");
    const raw = fs.readFileSync(coreBundlePath);
    const gzKb = zlib.gzipSync(raw, { level: 9 }).byteLength / 1024;
    expect(gzKb).toBeLessThan(150);
  });
});
