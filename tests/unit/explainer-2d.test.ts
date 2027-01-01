import { describe, expect, it } from "vitest";
import { compileHtml6 } from "@omega/html6-compiler";
import { evaluateFrame } from "@omega/html6-timeline";
import { applySvgTrimPaths, buildGraphicSvgDataUrl } from "@omega/html6-compositor";

describe("2D flat-vector explainer upgrades: SVG trim-paths, browser-mockup, comparison-cards, step-flow, and mascot", () => {
  it("rewrites data-h6-draw SVG elements into deterministic frame-locked Trim-Paths", () => {
    const svg = `
      <svg viewBox="0 0 100 100">
        <path d="M10 50 L90 50" stroke="#38bdf8" data-h6-draw data-h6-draw-delay="0.2" data-h6-draw-duration="0.5"/>
        <circle cx="50" cy="50" r="20" stroke="#fff" data-h6-draw="true"/>
        <rect x="0" y="0" width="10" height="10" fill="#000"/>
      </svg>
    `;

    // Before delay: path is completely hidden (stroke-dashoffset="1.0000")
    const before = applySvgTrimPaths(svg, 0.1, 1.0);
    expect(before).toContain('pathLength="1" stroke-dasharray="1" stroke-dashoffset="1.0000"');
    // Unmarked rect must stay untouched
    expect(before).toContain('<rect x="0" y="0" width="10" height="10" fill="#000"/>');

    // After delay + duration: path is completely drawn (stroke-dashoffset="0.0000")
    const after = applySvgTrimPaths(svg, 0.8, 1.0);
    expect(after).toContain('stroke-dashoffset="0.0000"');

    // Mid-draw: strictly between 0 and 1
    const mid = applySvgTrimPaths(svg, 0.45, 1.0);
    const match = /stroke-dashoffset="([0-9.]+)"/.exec(mid);
    expect(match).not.toBeNull();
    const offset = Number(match![1]);
    expect(offset).toBeGreaterThan(0);
    expect(offset).toBeLessThan(1);
  });

  it("compiles and renders browser-mockup, comparison-cards, step-flow, and mascot presets", () => {
    const compiled = compileHtml6(`
      <h6-film id="digital-brokers-style" fps="24" width="1280" height="720">
        <h6-scene id="s1" duration="6s">
          <h6-timeline>
            <h6-graphic id="g-cards" preset="comparison-cards" start="0s" end="2s"
              title="$50 | $500 | $5,000" subtitle="BASIC | BEST MATCH | AGENCY"
              accent="#38bdf8" highlight="1" stagger="0.12"></h6-graphic>
            <h6-graphic id="g-browser" preset="browser-mockup" start="2s" end="4s"
              title="FIND YOUR SUPPLIER" subtitle="digitalbrokers.example"
              accent="#22c55e"></h6-graphic>
            <h6-graphic id="g-flow" preset="step-flow" start="4s" end="5s"
              title="BRIEF | MATCH | LAUNCH" subtitle="HOW IT WORKS"
              accent="#facc15" highlight="2" stagger="0.2"></h6-graphic>
            <h6-graphic id="g-mascot" preset="mascot" start="5s" end="6s"
              title="IT'S FREE!" pose="wave" accent="#6366f1"></h6-graphic>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `);

    expect(compiled.ok).toBe(true);
    expect(compiled.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);

    // 1. comparison-cards (frame 12 = 0.5s)
    const cardsDecoded = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 12).activeGraphics[0]!, 1280, 720).split(",")[1]!
    );
    expect(cardsDecoded).toContain("$50");
    expect(cardsDecoded).toContain("$500");
    expect(cardsDecoded).toContain("$5,000");
    expect(cardsDecoded).toContain("BEST MATCH");
    expect(cardsDecoded).toContain('pathLength="1" stroke-dasharray="1"');

    // 2. browser-mockup (frame 72 = 3.0s, after cursor click ripple)
    const browserDecoded = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 72).activeGraphics[0]!, 1280, 720).split(",")[1]!
    );
    expect(browserDecoded).toContain("FIND YOUR SUPPLIER");
    expect(browserDecoded).toContain("digitalbrokers.example");
    expect(browserDecoded).toContain("START MATCH");

    // 3. step-flow (frame 108 = 4.5s)
    const flowDecoded = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 108).activeGraphics[0]!, 1280, 720).split(",")[1]!
    );
    expect(flowDecoded).toContain("BRIEF");
    expect(flowDecoded).toContain("MATCH");
    expect(flowDecoded).toContain("LAUNCH");
    expect(flowDecoded).toContain('pathLength="1" stroke-dasharray="1"');

    // 4. mascot puppet (frame 124 vs frame 132 must animate arm pivot & mouth deterministically)
    const m0 = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 124).activeGraphics[0]!, 1280, 720).split(",")[1]!
    );
    const m1 = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 132).activeGraphics[0]!, 1280, 720).split(",")[1]!
    );
    expect(m0).toContain("IT'S FREE!");
    expect(m0).toContain("rotate(");
    expect(m0).not.toBe(m1);
  });

  it("applies data-h6-draw automatically inside custom <h6-graphic> markup", () => {
    const compiled = compileHtml6(`
      <h6-film id="custom-trim" fps="24" width="1280" height="720">
        <h6-scene id="s1" duration="2s">
          <h6-timeline>
            <h6-graphic id="g-custom-draw" preset="custom" fullbleed="true" start="0s" end="2s">
              <svg viewBox="0 0 200 60" width="200" height="60">
                <path d="M10 30 Q100 0 190 30" fill="none" stroke="#fff" stroke-width="4" data-h6-draw data-h6-draw-duration="1.0"/>
              </svg>
            </h6-graphic>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `);

    expect(compiled.ok).toBe(true);
    const decodedStart = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 0).activeGraphics[0]!, 1280, 720).split(",")[1]!
    );
    const decodedEnd = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 30).activeGraphics[0]!, 1280, 720).split(",")[1]!
    );
    expect(decodedStart).toContain('stroke-dashoffset="1.0000"');
    expect(decodedEnd).toContain('stroke-dashoffset="0.0000"');
  });
});
