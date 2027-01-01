import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { compileHtml6 } from "@omega/html6-compiler";
import { evaluateFrame } from "@omega/html6-timeline";
import { buildGraphicSvgDataUrl } from "@omega/html6-compositor";
import { computeScrollFrame } from "@omega/html6";

describe("Landing.love-inspired upgrades: scroll-driven 3D & staggered kinetic split-text", () => {
  it("maps page scroll progress deterministically to exact integer frames with clamping", () => {
    expect(computeScrollFrame(0, 0, 1000, 144)).toEqual({ progress: 0, frame: 0 });
    expect(computeScrollFrame(-120, 0, 1000, 144)).toEqual({ progress: 0, frame: 0 });
    expect(computeScrollFrame(500, 0, 1000, 144)).toEqual({ progress: 0.5, frame: 72 });
    expect(computeScrollFrame(1000, 0, 1000, 144)).toEqual({ progress: 1, frame: 143 });
    expect(computeScrollFrame(2500, 0, 1000, 144)).toEqual({ progress: 1, frame: 143 });
  });

  it("compiles scroll='true' and renders staggered per-word and per-character split-text SVG overlays", () => {
    const html = `
      <h6-film id="scroll-split-demo" fps="24" width="1280" height="720" scroll="true">
        <h6-scene id="s1" duration="2s">
          <h6-timeline>
            <h6-graphic id="g-word" preset="split-text" split="word" stagger="0.1" start="0s" end="2s"
              title="HELLO FUTURE WEB" subtitle="STAGGERED WORD REVEAL" accent="#38bdf8"></h6-graphic>
            <h6-graphic id="g-char" preset="split-text" split="char" stagger="0.04" start="0s" end="2s"
              title="HTML6" accent="#ffd166"></h6-graphic>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `;
    const compiled = compileHtml6(html, { strict: true });
    expect(compiled.ok).toBe(true);
    expect(compiled.ir?.film.scroll).toBe(true);

    // At frame 6 (0.25s), word 0 ("HELLO") is much further revealed than word 2 ("WEB")
    const state = evaluateFrame(compiled.ir!, 6);
    const wordGraphic = state.activeGraphics.find((g) => g.graphic.id === "g-word")!;
    const charGraphic = state.activeGraphics.find((g) => g.graphic.id === "g-char")!;

    const wordSvg = decodeURIComponent(buildGraphicSvgDataUrl(wordGraphic, 1280, 720).split(",")[1]!);
    expect(wordSvg).toContain("HELLO");
    expect(wordSvg).toContain("FUTURE");
    expect(wordSvg).toContain("WEB");
    expect(wordSvg).toContain("overflow:hidden");
    expect(wordSvg).toContain("filter:blur(");
    expect(wordSvg).toContain("STAGGERED WORD REVEAL");

    const charSvg = decodeURIComponent(buildGraphicSvgDataUrl(charGraphic, 1280, 720).split(",")[1]!);
    expect(charSvg).toContain(">H<");
    expect(charSvg).toContain(">6<");
  });

  it("validates the embedded <h6-film> inside examples/scroll-3d-landing/index.html", () => {
    const raw = fs.readFileSync(path.resolve("examples/scroll-3d-landing/index.html"), "utf8");
    const match = raw.match(/<template id="scroll-film-source">([\s\S]*?)<\/template>/);
    expect(match?.[1]).toBeTruthy();
    const res = compileHtml6(match![1]!, { strict: true });
    expect(res.ok).toBe(true);
    expect(res.ir?.film.scroll).toBe(true);
    expect(res.ir?.transitions[0]?.type).toBe("zoom-blur");
  });
});
