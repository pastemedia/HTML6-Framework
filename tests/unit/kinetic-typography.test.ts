import { describe, expect, it, vi } from "vitest";
import { parseTimeToFrames } from "@omega/html6-ir";
import { compileHtml6 } from "@omega/html6-compiler";
import { evaluateFrame } from "@omega/html6-timeline";
import {
  buildDeterministicKeyframeCss,
  buildGraphicSvgDataUrl,
  drawOverlaysToCanvas2D,
  rewriteInlineAnimationDelays
} from "@omega/html6-compositor";
import { getTheme } from "@omega/html6-themes";

describe("Kinetic typography upgrades: stagger delays, fullbleed stage, BPM beats, kinetic presets, and motion-blur/beat-flash", () => {
  it("preserves per-element animation-delay and --h6-delay staggers across <style> and inline styles", () => {
    const css = `
      @keyframes pop { 0% { transform: scale(2); opacity: 0; } 100% { transform: scale(1); opacity: 1; } }
      .w1 { animation: pop 0.3s ease-out both; animation-delay: 0.0s; }
      .w2 { animation: pop 0.3s ease-out both; animation-delay: 200ms; }
      .w3 { animation: pop 0.3s ease-out both; --h6-delay: 0.45s; }
    `;
    const locked = buildDeterministicKeyframeCss(css, 0.5);
    expect(locked).toContain(":where(.h6-graphic-root *, .h6-graphic-root)");
    expect(locked).toContain("animation-play-state: paused !important;");
    expect(locked).toContain("animation-delay: -0.5000s !important;");
    expect(locked).toContain("animation-delay: calc(0.0s - 0.5000s) !important");
    expect(locked).toContain("animation-delay: calc(200ms - 0.5000s) !important");
    expect(locked).toContain("--h6-delay: 0.45s; animation-delay: calc(0.45s - 0.5000s) !important");

    const inlineHtml = `<span style="animation: pop 0.3s both; animation-delay: 0.25s;">WORD</span>`;
    const rewrittenInline = rewriteInlineAnimationDelays(inlineHtml, 0.5);
    expect(rewrittenInline).toContain("animation-delay: calc(0.25s - 0.5000s) !important");
  });

  it("supports BPM beat duration units (b), fullbleed zero-fade stage, and beat CSS custom properties", () => {
    // At 120 BPM & 60 fps -> 1 beat = 0.5s = 30 frames; 4b = 120 frames
    expect(parseTimeToFrames("1b", { num: 60, den: 1 }, 120)).toBe(30);
    expect(parseTimeToFrames("0.5b", { num: 60, den: 1 }, 120)).toBe(15);
    expect(parseTimeToFrames("4b", { num: 60, den: 1 }, 120)).toBe(120);

    const compiled = compileHtml6(`
      <h6-film id="kinetic-short-beats" fps="60" width="1080" height="1920" bpm="120">
        <h6-scene id="s1" duration="4b">
          <h6-timeline>
            <h6-graphic id="g-stage" preset="custom" fullbleed="true" start="0b" end="4b" opacity="1">
              <style>
                .w2 { animation: slam 0.3s both; animation-delay: 0.5s; }
              </style>
              <div class="stage">
                <span class="w2" style="--h6-delay: 0.5s;">BEAT {{beat}}</span>
              </div>
            </h6-graphic>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `);

    expect(compiled.ok).toBe(true);
    expect(compiled.ir!.film.bpm).toBe(120);
    expect(compiled.ir!.scenes[0]!.durationFrames).toBe(120);

    const gfx = compiled.ir!.scenes[0]!.graphics![0]!;
    expect(gfx.fullbleed).toBe(true);
    expect(gfx.startFrame).toBe(0);
    expect(gfx.endFrame).toBe(120);

    // Frame 45 at 60fps = 0.75s = 1.5 beats at 120 BPM (beat index 1, phase 0.5)
    const state = evaluateFrame(compiled.ir!, 45);
    expect(state.bpm).toBe(120);
    const active = state.activeGraphics[0]!;
    expect(active.bpm).toBe(120);

    const svgUrl = buildGraphicSvgDataUrl(active, 1080, 1920);
    const decoded = decodeURIComponent(svgUrl.split(",")[1]!);
    expect(decoded).toContain("--h6-bpm:120;");
    expect(decoded).toContain("--h6-beat:1;");
    expect(decoded).toContain("--h6-beat-phase:0.50000;");
    expect(decoded).toContain("BEAT 1");
    expect(decoded).toContain("display:block;position:relative;overflow:hidden;");
    // Fullbleed must NOT apply the automatic slide-in translateY wrapper
    expect(decoded).not.toContain("transform:translateY(");
    expect(decoded).toContain("animation-delay: calc(0.5s - 0.7500s) !important");
  });

  it("renders kinetic-slam, kinetic-roll, and kinetic-whip presets cleanly for 9:16 vertical Shorts", () => {
    const compiled = compileHtml6(`
      <h6-film id="ae-kinetic-presets" fps="60" width="1080" height="1920" bpm="120">
        <h6-scene id="s1" duration="6b">
          <h6-timeline>
            <h6-graphic id="g-slam" preset="kinetic-slam" start="0b" end="2b"
              title="NEVER | STILL" subtitle="AFTER EFFECTS STYLE" bg="#09090b" color="#ffffff"
              accent="#facc15" invert-on-beat="true" motion-blur="0.6"></h6-graphic>
            <h6-graphic id="g-roll" preset="kinetic-roll" start="2b" end="4b"
              title="FAST | BOLD | MOTION" subtitle="HTML6 KINETIC" bg="#111827" color="#ffffff"
              accent="#38bdf8" stagger="0.1"></h6-graphic>
            <h6-graphic id="g-whip" preset="kinetic-whip" start="4b" end="6b"
              title="TURN | THE | CAMERA" subtitle="90 DEG WHIP" bg="#09090b" color="#ffffff"
              accent="#f43f5e" invert-on-beat="true" motion-blur="0.7"></h6-graphic>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `);

    expect(compiled.ok).toBe(true);
    expect(compiled.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);

    // 1. kinetic-slam: beat 0 (frame 2) shows NEVER on dark bg with motion blur; beat 1 (frame 35) inverts to light bg + STILL
    const slamBeat0 = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 2).activeGraphics[0]!, 1080, 1920).split(",")[1]!
    );
    const slamBeat1 = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 35).activeGraphics[0]!, 1080, 1920).split(",")[1]!
    );
    expect(slamBeat0).toContain("NEVER");
    expect(slamBeat0).toContain("background:#09090b");
    expect(slamBeat0).toContain("blur(");
    expect(slamBeat1).toContain("STILL");
    expect(slamBeat1).toContain("background:#f8fafc");

    // 2. kinetic-roll: frame 70 (inside 2b..4b = frames 60..120) renders masked overflow:hidden lines
    const rollDecoded = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 70).activeGraphics[0]!, 1080, 1920).split(",")[1]!
    );
    expect(rollDecoded).toContain("overflow:hidden");
    expect(rollDecoded).toContain("FAST");
    expect(rollDecoded).toContain("BOLD");
    expect(rollDecoded).toContain("MOTION");

    // 3. kinetic-whip: frame 145 (near end of beat 0 inside 4b..6b = 120..180, inside whip window) has active rotation + blur
    const whipDecoded = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 146).activeGraphics[0]!, 1080, 1920).split(",")[1]!
    );
    expect(whipDecoded).toContain("TURN");
    expect(whipDecoded).toContain("CAMERA");
    expect(whipDecoded).toContain("rotate(");
    expect(whipDecoded).toContain("blur(");
  });

  it("compiles and renders post-graphic motion-blur and beat-flash effects deterministically", () => {
    const compiled = compileHtml6(`
      <h6-film id="kinetic-fx" fps="60" width="1080" height="1920" bpm="120" seed="19">
        <h6-scene id="s1" duration="2b">
          <h6-timeline>
            <h6-effect id="fx-blur" type="motion-blur" start="0b" end="1b" intensity="0.8" angle="90"></h6-effect>
            <h6-effect id="fx-flash" type="beat-flash" start="0b" end="2b" intensity="0.7" color="#ffffff"></h6-effect>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `);

    expect(compiled.ok).toBe(true);
    const fx = compiled.ir!.scenes[0]!.effects;
    expect(fx[0]!.params.angle).toBe(90);

    const strokeSpy = vi.fn();
    const fillRectSpy = vi.fn();
    const mockCtx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: strokeSpy,
      fillRect: fillRectSpy,
      globalCompositeOperation: "source-over",
      globalAlpha: 1,
      fillStyle: "",
      strokeStyle: "",
      lineWidth: 1
    } as unknown as CanvasRenderingContext2D;

    const theme = getTheme("semiflat");
    // Frame 15 = peak of motion-blur bell curve (0..30)
    const stMid = evaluateFrame(compiled.ir!, 15);
    drawOverlaysToCanvas2D(mockCtx, {
      width: 1080,
      height: 1920,
      theme,
      subtitles: [],
      effects: stMid.activeEffects,
      sceneLocalFrame: 15,
      fps: 60,
      sceneSeed: 19,
      bpm: stMid.bpm,
      layerPass: "post-graphic"
    });
    expect(strokeSpy).toHaveBeenCalled();

    // Frame 30 = exact downbeat 1 at 120 BPM -> beat-flash fires fillRect
    fillRectSpy.mockClear();
    const stBeat = evaluateFrame(compiled.ir!, 30);
    drawOverlaysToCanvas2D(mockCtx, {
      width: 1080,
      height: 1920,
      theme,
      subtitles: [],
      effects: stBeat.activeEffects,
      sceneLocalFrame: 30,
      fps: 60,
      sceneSeed: 19,
      bpm: stBeat.bpm,
      layerPass: "post-graphic"
    });
    expect(fillRectSpy).toHaveBeenCalledTimes(1);
  });
});
