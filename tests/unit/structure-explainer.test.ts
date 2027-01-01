import { describe, expect, it } from "vitest";
import { compileHtml6 } from "@omega/html6-compiler";
import { evaluateFrame } from "@omega/html6-timeline";
import { buildGraphicSvgDataUrl } from "@omega/html6-compositor";

describe("Structure explainer presets: layer-stack, hierarchy-tree, and blueprint-callout", () => {
  it("compiles and renders all three structure explainer presets deterministically", () => {
    const compiled = compileHtml6(`
      <h6-film id="structure-explainer" fps="24" width="1280" height="720">
        <h6-scene id="s1" duration="6s">
          <h6-timeline>
            <h6-graphic id="g-stack" preset="layer-stack" start="0s" end="2s"
              title="UI | API | ENGINE | DATABASE" subtitle="SYSTEM STACK"
              accent="#38bdf8" highlight="2" stagger="0.15"></h6-graphic>
            <h6-graphic id="g-tree" preset="hierarchy-tree" start="2s" end="4s"
              title="DESIGN | CODE | AUDIO | EXPORT" subtitle="HTML6 CORE"
              accent="#22c55e" highlight="1" stagger="0.12"></h6-graphic>
            <h6-graphic id="g-bp" preset="blueprint-callout" start="4s" end="6s"
              title="IR | TIMELINE | AUDIO | RENDER" subtitle="FILM ENGINE"
              accent="#38bdf8" stagger="0.15"></h6-graphic>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `);

    expect(compiled.ok).toBe(true);
    expect(compiled.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);

    // 1. layer-stack (frame 24 = 1.0s)
    const stackDecoded = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 24).activeGraphics[0]!, 1280, 720).split(",")[1]!
    );
    expect(stackDecoded).toContain("SYSTEM STACK");
    expect(stackDecoded).toContain("UI");
    expect(stackDecoded).toContain("API");
    expect(stackDecoded).toContain("ENGINE");
    expect(stackDecoded).toContain("DATABASE");
    expect(stackDecoded).toContain("rotateX(56deg) rotateZ(-30deg)");

    // 2. hierarchy-tree (frame 72 = 3.0s)
    const treeDecoded = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 72).activeGraphics[0]!, 1280, 720).split(",")[1]!
    );
    expect(treeDecoded).toContain("HTML6 CORE");
    expect(treeDecoded).toContain("DESIGN");
    expect(treeDecoded).toContain("CODE");
    expect(treeDecoded).toContain("AUDIO");
    expect(treeDecoded).toContain("EXPORT");
    expect(treeDecoded).toContain('pathLength="1" stroke-dasharray="1"');

    // 3. blueprint-callout (frame 120 = 5.0s)
    const bpDecoded = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 120).activeGraphics[0]!, 1280, 720).split(",")[1]!
    );
    expect(bpDecoded).toContain("FILM ENGINE");
    expect(bpDecoded).toContain("IR");
    expect(bpDecoded).toContain("TIMELINE");
    expect(bpDecoded).toContain("RENDER");
    expect(bpDecoded).toContain('pathLength="1" stroke-dasharray="1"');
  });
});
