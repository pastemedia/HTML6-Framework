import { describe, expect, it } from "vitest";
import { compileHtml6 } from "@omega/html6-compiler";
import { evaluateFrame } from "@omega/html6-timeline";
import { isShaderTransition, SHADER_TRANSITION_TYPES } from "@omega/html6-renderer-three";

describe("GPU WebGL2 Shader Transitions (<h6-transition>)", () => {
  it("compiles all 10 transition types in strict mode and rejects unknown transition types", () => {
    const allTypes = [
      "cut",
      "fade",
      "crossfade",
      "dip-to-black",
      "wipe-left",
      "wipe-right",
      "radial-wipe",
      "zoom-blur",
      "glitch",
      "displacement"
    ] as const;

    for (const type of allTypes) {
      const html = `
        <h6-film id="tr-${type}" fps="24" width="640" height="360">
          <h6-scene id="s1" duration="1s"><h6-camera id="c1"></h6-camera><h6-timeline><h6-shot camera="c1" start="0s" end="1s"></h6-shot></h6-timeline></h6-scene>
          <h6-transition type="${type}" duration="0.5s"></h6-transition>
          <h6-scene id="s2" duration="1s"><h6-camera id="c2"></h6-camera><h6-timeline><h6-shot camera="c2" start="0s" end="1s"></h6-shot></h6-timeline></h6-scene>
        </h6-film>
      `;
      const res = compileHtml6(html, { strict: true });
      expect(res.ok).toBe(true);
      expect(res.ir?.transitions[0]?.type).toBe(type);
    }

    const invalid = compileHtml6(
      `<h6-film id="bad-tr" fps="24" width="640" height="360">
        <h6-scene id="s1" duration="1s"></h6-scene>
        <h6-transition type="star-wipe-invalid" duration="0.5s"></h6-transition>
        <h6-scene id="s2" duration="1s"></h6-scene>
      </h6-film>`,
      { strict: true }
    );
    expect(invalid.ok).toBe(false);
    expect(invalid.diagnostics.some((d) => d.code === "H6_INVALID_ENUM")).toBe(true);
  });

  it("classifies shader transitions accurately and sweeps once cleanly without replaying on incoming scene", () => {
    expect(SHADER_TRANSITION_TYPES).toEqual([
      "crossfade",
      "wipe-left",
      "wipe-right",
      "radial-wipe",
      "zoom-blur",
      "glitch",
      "displacement"
    ]);
    expect(isShaderTransition("zoom-blur")).toBe(true);
    expect(isShaderTransition("displacement")).toBe(true);
    expect(isShaderTransition("glitch")).toBe(true);
    expect(isShaderTransition("cut")).toBe(false);
    expect(isShaderTransition("fade")).toBe(false);

    const html = `
      <h6-film id="sweep-once" fps="24" width="640" height="360">
        <h6-scene id="s1" duration="1s"></h6-scene>
        <h6-transition type="wipe-left" duration="0.5s"></h6-transition>
        <h6-scene id="s2" duration="1s"></h6-scene>
      </h6-film>
    `;
    const compiled = compileHtml6(html);
    expect(compiled.ok).toBe(true);
    const ir = compiled.ir!;

    // s1 frames [0..11]: no transition yet
    expect(evaluateFrame(ir, 5).activeTransition).toBeUndefined();
    // s1 frames [12..23]: single clean wipe-left sweep from 0 -> 1
    const mid = evaluateFrame(ir, 18);
    expect(mid.activeTransition?.transition.type).toBe("wipe-left");
    expect(mid.activeTransition?.progress).toBeGreaterThan(0.45);
    expect(mid.activeTransition?.progress).toBeLessThan(0.6);
    // s2 frame 0 (global frame 24): already 100% incoming scene — must NOT replay transition
    expect(evaluateFrame(ir, 24).activeTransition).toBeUndefined();
  });
});
