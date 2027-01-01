import { describe, expect, it } from "vitest";
import { compileHtml6 } from "@omega/html6-compiler";
import { easeValue, evaluateFrame, evaluateSpring } from "@omega/html6-timeline";
import { buildGraphicSvgDataUrl } from "@omega/html6-compositor";

describe("Apple-style motion upgrades: spring easing, map-route, and glass-sheet presets", () => {
  it("evaluates damped harmonic spring physics with gentle overshoot and exact endpoints", () => {
    expect(evaluateSpring(0)).toBe(0);
    expect(evaluateSpring(1)).toBe(1);
    expect(easeValue(0, "spring")).toBe(0);
    expect(easeValue(1, "spring")).toBe(1);

    // Mid-curve produces smooth overshoot > 1.0 before settling
    const samples = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6].map((t) => evaluateSpring(t));
    expect(Math.max(...samples)).toBeGreaterThan(1.0);
    expect(evaluateSpring(0.9)).toBeCloseTo(1.0, 2);
  });

  it("compiles easing='spring' on <h6-keyframe> and evaluates spring-interpolated positions", () => {
    const compiled = compileHtml6(`
      <h6-film id="spring-film" fps="60" width="1080" height="1920">
        <h6-scene id="s1" duration="1s">
          <h6-prop id="card" src="asset:crate@1" position="0 0 0"></h6-prop>
          <h6-camera id="cam" position="0 0 5" look-at="0 0 0"></h6-camera>
          <h6-timeline>
            <h6-shot camera="cam" start="0s" end="1s"></h6-shot>
            <h6-keyframe target="card" property="position" at="0s" value="0 0 0" easing="spring"></h6-keyframe>
            <h6-keyframe target="card" property="position" at="1s" value="10 0 0"></h6-keyframe>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `);

    expect(compiled.ok).toBe(true);
    const st0 = evaluateFrame(compiled.ir!, 0);
    const st20 = evaluateFrame(compiled.ir!, 20);
    const st59 = evaluateFrame(compiled.ir!, 59);
    expect(st0.objects["card"]!.transform.position[0]).toBeCloseTo(0, 4);
    expect(st20.objects["card"]!.transform.position[0]).toBeGreaterThan(9.5);
    expect(st59.objects["card"]!.transform.position[0]).toBeCloseTo(10, 1);
  });

  it("renders map-route and glass-sheet Apple-style UI motion presets for 9:16 vertical Shorts", () => {
    const compiled = compileHtml6(`
      <h6-film id="apple-maps-short" fps="60" width="1080" height="1920" bpm="120">
        <h6-scene id="route" duration="4b">
          <h6-timeline>
            <h6-graphic id="g-map" preset="map-route" start="0b" end="2b"
              title="12 min" subtitle="4.8 km · Fastest Route" accent="#0a84ff"></h6-graphic>
            <h6-graphic id="g-sheet" preset="glass-sheet" start="2b" end="4b"
              title="Arriving at Studio" subtitle="Turn right onto Market St" accent="#30d158"></h6-graphic>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `);

    expect(compiled.ok).toBe(true);
    expect(compiled.diagnostics.filter((d) => d.severity === "error")).toHaveLength(0);

    // map-route at frame 30 (0.5s): tilted 3D plane, Trim-Paths route, ETA pill
    const mapDecoded = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 30).activeGraphics[0]!, 1080, 1920).split(",")[1]!
    );
    expect(mapDecoded).toContain("rotateX(");
    expect(mapDecoded).toContain('pathLength="1" stroke-dasharray="1"');
    expect(mapDecoded).toContain("12 min");
    expect(mapDecoded).toContain("4.8 km");
    expect(mapDecoded).toContain("GO");

    // glass-sheet at frame 85: floating 3D card with rim highlight and title
    const sheetDecoded = decodeURIComponent(
      buildGraphicSvgDataUrl(evaluateFrame(compiled.ir!, 85).activeGraphics[0]!, 1080, 1920).split(",")[1]!
    );
    expect(sheetDecoded).toContain("Arriving at Studio");
    expect(sheetDecoded).toContain("Turn right onto Market St");
    expect(sheetDecoded).toContain("perspective:");
    expect(sheetDecoded).toContain("rotateX(");
  });
});
