import { describe, expect, it, vi } from "vitest";
import { compileHtml6, desugarShorthandHtml6, extractGraphicImageUris } from "@omega/html6-compiler";
import { computePaperBoilOffset, evaluateFrame, quantizeFrame } from "@omega/html6-timeline";
import { buildGraphicSvgDataUrl, drawOverlaysToCanvas2D, inlineGraphicImageUris } from "@omega/html6-compositor";
import { getTheme } from "@omega/html6-themes";

describe("Collage animation upgrades: graphic image inlining, <h6-cutout> + matte transforms, posterize-fps & paper-boil", () => {
  it("extracts and auto-inlines local and asset: image URIs inside <h6-graphic> HTML and CSS", () => {
    const rawHtml = `
      <style>
        .card { background-image: url("asset:paper-bg@1"); clip-path: url(#torn-edge); }
        .stamp { background: url('assets/stamp.webp') no-repeat; }
      </style>
      <div class="card">
        <img src="asset:hero-cutout@1" alt="hero" />
        <img src="data:image/png;base64,AAAA" alt="already-inline" />
        <svg viewBox="0 0 100 100"><image href="assets/arrow.svg" width="100" height="100"/></svg>
      </div>
    `;

    const extracted = extractGraphicImageUris(rawHtml);
    expect(extracted).toEqual([
      "asset:hero-cutout@1",
      "assets/arrow.svg",
      "asset:paper-bg@1",
      "assets/stamp.webp"
    ]);

    const compiled = compileHtml6(`
      <h6-film id="collage-graphic-demo" fps="24" width="1280" height="720">
        <h6-scene id="s1" duration="2s">
          <h6-timeline>
            <h6-graphic id="g-collage" preset="custom" start="0s" end="2s" posterize-fps="8">
              ${rawHtml}
            </h6-graphic>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `);

    expect(compiled.ok).toBe(true);
    expect(compiled.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);

    const graphic = compiled.ir!.scenes[0]!.graphics![0]!;
    expect(graphic.posterizeFps).toBe(8);
    expect(graphic.imageAssets).toEqual([
      "asset:hero-cutout@1",
      "assets/arrow.svg",
      "asset:paper-bg@1",
      "assets/stamp.webp"
    ]);
    expect(compiled.ir!.assets.some((a) => a.uri === "asset:hero-cutout@1" && a.kind === "texture")).toBe(true);
    expect(compiled.ir!.assets.some((a) => a.uri === "asset:paper-bg@1" && a.kind === "texture")).toBe(true);

    // 8 fps inside 24 fps -> frames 0, 1, 2 quantize to 0; frame 3 snaps to 3 (0.125s)
    const f0 = evaluateFrame(compiled.ir!, 0).activeGraphics[0]!;
    const f2 = evaluateFrame(compiled.ir!, 2).activeGraphics[0]!;
    const f3 = evaluateFrame(compiled.ir!, 3).activeGraphics[0]!;
    expect(f0.elapsedSeconds).toBe(0);
    expect(f2.elapsedSeconds).toBe(0);
    expect(f3.elapsedSeconds).toBeCloseTo(3 / 24, 5);

    const svgUrl = buildGraphicSvgDataUrl(f3, 1280, 720, {
      imageDataUris: {
        "asset:hero-cutout@1": "data:image/png;base64,HERO_PNG",
        "asset:paper-bg@1": "data:image/jpeg;base64,PAPER_JPG",
        "assets/arrow.svg": "data:image/svg+xml;base64,ARROW_SVG",
        "assets/stamp.webp": "data:image/webp;base64,STAMP_WEBP"
      }
    });
    const decoded = decodeURIComponent(svgUrl.split(",")[1]!);
    expect(decoded).toContain('src="data:image/png;base64,HERO_PNG"');
    expect(decoded).toContain('url("data:image/jpeg;base64,PAPER_JPG")');
    expect(decoded).toContain('href="data:image/svg+xml;base64,ARROW_SVG"');
    expect(decoded).toContain('url("data:image/webp;base64,STAMP_WEBP")');
    expect(decoded).toContain("url(#torn-edge)");
    expect(decoded).toContain("animation-delay: -0.1250s !important;");

    // Direct helper safety when map is empty
    const unchanged = inlineGraphicImageUris(`<img src="a.png"/>`, `.x{background:url(b.png)}`, {});
    expect(unchanged.html).toBe(`<img src="a.png"/>`);
    expect(unchanged.css).toBe(`.x{background:url(b.png)}`);
  });

  it("compiles <h6-cutout>, shorthand <cutout>, and <h6-matte> transforms with posterize-fps and deterministic paper boil", () => {
    const shorthand = desugarShorthandHtml6(`
      <film id="shorthand-collage" fps="24" width="1280" height="720">
        <scene id="s1" duration="2s" posterize-fps="8">
          <cutout id="crane" src="asset:crane@1" position="-2 0 -4" rotation="0 0 -5" width="4" height="3" boil="0.5" shadow="true" />
          <matte id="paper-wall" src="asset:wall@1" position="1 0 -10" depth="10" parallax="0.2" />
          <camera id="cam" position="0 0 5" look-at="0 0 0" />
          <timeline>
            <shot camera="cam" start="0s" end="2s" />
            <keyframe target="crane" property="position" at="0s" value="-2 0 -4" easing="linear" />
            <keyframe target="crane" property="position" at="1s" value="2 0 -4" />
            <keyframe target="crane" property="opacity" at="0s" value="0" easing="linear" />
            <keyframe target="crane" property="opacity" at="1s" value="1" />
            <keyframe target="paper-wall" property="position" at="0s" value="1 0 -10" easing="linear" />
            <keyframe target="paper-wall" property="position" at="1s" value="-1 0 -10" />
            <keyframe target="paper-wall" property="opacity" at="0s" value="0.5" />
          </timeline>
        </scene>
      </film>
    `);

    const compiled = compileHtml6(shorthand);
    expect(compiled.ok).toBe(true);
    expect(compiled.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);
    expect(compiled.ir!.scenes[0]!.posterizeFps).toBe(8);

    // Quantize helper sanity
    expect(quantizeFrame(0, { num: 24, den: 1 }, 8)).toBe(0);
    expect(quantizeFrame(2, { num: 24, den: 1 }, 8)).toBe(0);
    expect(quantizeFrame(3, { num: 24, den: 1 }, 8)).toBe(3);
    expect(quantizeFrame(5, { num: 24, den: 1 }, 8)).toBe(3);
    expect(quantizeFrame(6, { num: 24, den: 1 }, 8)).toBe(6);

    // Cutout inherits scene posterize-fps=8 -> frames 0, 1, 2 must have identical quantized position/opacity/boil
    const st0 = evaluateFrame(compiled.ir!, 0);
    const st2 = evaluateFrame(compiled.ir!, 2);
    const st3 = evaluateFrame(compiled.ir!, 3);

    const c0 = st0.objects["crane"]!;
    const c2 = st2.objects["crane"]!;
    const c3 = st3.objects["crane"]!;

    expect(c0.kind).toBe("cutout");
    expect(c0.cutoutWidth).toBe(4);
    expect(c0.cutoutHeight).toBe(3);
    expect(c0.cutoutShadow).toBe(true);
    expect(c0.transform.position).toEqual(c2.transform.position);
    expect(c0.transform.rotation).toEqual(c2.transform.rotation);
    expect(c0.opacity).toBe(c2.opacity);

    // At frame 3 (next 8fps bucket), cutout advances and boil shifts deterministically
    expect(c3.transform.position[0]).toBeGreaterThan(c0.transform.position[0]);
    expect(c3.opacity).toBeCloseTo(3 / 24, 4);
    expect(c3.transform.rotation[2]).not.toBe(c0.transform.rotation[2]);

    // Boil helper is deterministic
    expect(computePaperBoilOffset(4, 99, 0.5)).toEqual(computePaperBoilOffset(4, 99, 0.5));
    expect(computePaperBoilOffset(4, 99, 0)).toEqual({ dx: 0, dy: 0, drz: 0 });

    // Matte respects authored & keyframed X position and opacity
    const m0 = st0.objects["paper-wall"]!;
    const m12 = evaluateFrame(compiled.ir!, 12).objects["paper-wall"]!;
    expect(m0.transform.position[0]).toBeCloseTo(1, 4);
    expect(m12.transform.position[0]).toBeCloseTo(0, 4);
    expect(m0.opacity).toBeCloseTo(0.5, 4);
  });

  it("compiles and renders paper-texture and paper-boil collage overlay effects deterministically", () => {
    const compiled = compileHtml6(`
      <h6-film id="collage-fx" fps="24" width="1280" height="720" seed="77">
        <h6-scene id="s1" duration="2s">
          <h6-timeline>
            <h6-effect id="fx-paper" type="paper-texture" start="0s" end="2s" intensity="0.6" posterize-fps="8" color="#f4ebd0"></h6-effect>
            <h6-effect id="fx-boil" type="paper-boil" start="0s" end="2s" intensity="0.5" posterize-fps="8"></h6-effect>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `);

    expect(compiled.ok).toBe(true);
    const fxList = compiled.ir!.scenes[0]!.effects;
    expect(fxList).toHaveLength(2);
    expect(fxList[0]!.params.posterizeFps).toBe(8);
    expect(fxList[1]!.params.posterizeFps).toBe(8);

    const calls: string[] = [];
    const mockCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn((x: number, y: number) => calls.push(`M:${x.toFixed(1)},${y.toFixed(1)}`)),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      fillRect: vi.fn(),
      strokeRect: vi.fn((x: number, y: number) => calls.push(`R:${x.toFixed(2)},${y.toFixed(2)}`)),
      createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
      globalCompositeOperation: "source-over",
      globalAlpha: 1,
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1
    } as unknown as CanvasRenderingContext2D;

    const theme = getTheme("semiflat");
    const state0 = evaluateFrame(compiled.ir!, 0);
    const state2 = evaluateFrame(compiled.ir!, 2);
    const state3 = evaluateFrame(compiled.ir!, 3);

    calls.length = 0;
    drawOverlaysToCanvas2D(mockCtx, {
      width: 1280,
      height: 720,
      theme,
      subtitles: [],
      effects: state0.activeEffects,
      sceneLocalFrame: 0,
      fps: 24,
      sceneSeed: 77,
      skipPostPasses: true
    });
    const frame0Sig = calls.join("|");
    expect(frame0Sig.length).toBeGreaterThan(20);

    // Frame 2 is still in bucket 0 at 8fps -> identical procedural paper-texture + paper-boil strokes
    calls.length = 0;
    drawOverlaysToCanvas2D(mockCtx, {
      width: 1280,
      height: 720,
      theme,
      subtitles: [],
      effects: state2.activeEffects,
      sceneLocalFrame: 2,
      fps: 24,
      sceneSeed: 77,
      skipPostPasses: true
    });
    expect(calls.join("|")).toBe(frame0Sig);

    // Frame 3 enters bucket 1 -> stepped paper texture + boil shifts deterministically
    calls.length = 0;
    drawOverlaysToCanvas2D(mockCtx, {
      width: 1280,
      height: 720,
      theme,
      subtitles: [],
      effects: state3.activeEffects,
      sceneLocalFrame: 3,
      fps: 24,
      sceneSeed: 77,
      skipPostPasses: true
    });
    expect(calls.join("|")).not.toBe(frame0Sig);
  });
});
