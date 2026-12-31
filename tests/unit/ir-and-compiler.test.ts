import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  computeIRHash,
  frameToSeconds,
  framesToAudioSamples,
  isFrameInRange,
  migrateIR,
  parseRationalFps,
  parseTimeToFrames,
  validateSceneIR
} from "@omega/html6-ir";
import { compileHtml6, sanitizeOverlayText } from "@omega/html6-compiler";
import { generateAICatalogue, generateTypeDeclarations, listComponents } from "@omega/html6-components";

describe("IR, Rational FPS & Schema Validation", () => {
  it("handles rational FPS (24/1, 25/1, 30000/1001) and exact frame timestamps", () => {
    const fps24 = parseRationalFps("24");
    expect(fps24).toEqual({ num: 24, den: 1 });
    expect(frameToSeconds(24, fps24)).toBe(1);
    expect(parseTimeToFrames("60s", fps24)).toBe(1440);
    expect(framesToAudioSamples(1440, fps24, 48000)).toBe(2_880_000);

    const ntsc = parseRationalFps("30000/1001");
    expect(ntsc).toEqual({ num: 30000, den: 1001 });
    expect(frameToSeconds(30000, ntsc)).toBeCloseTo(1001, 6);
    expect(isFrameInRange(0, 0, 10)).toBe(true);
    expect(isFrameInRange(10, 0, 10)).toBe(false); // half-open [start, end)
  });

  it("migrates legacy 0.0.x IR cleanly to 0.1.0", () => {
    const legacy = {
      irVersion: "0.0.1",
      film: { id: "legacy-film", fps: 24, width: 1280, height: 720, totalFrames: 24 },
      scenes: [
        {
          id: "s1",
          startFrame: 0,
          endFrame: 24,
          durationFrames: 24,
          layers: [],
          cameras: [],
          lights: [],
          timeline: { shots: [], actions: [], dialogues: [], audio: [] },
          effects: [],
          subtitles: [],
          styles: {}
        }
      ]
    };
    const migrated = migrateIR(legacy);
    expect(migrated.migratedTo).toBe("0.1.0");
    expect(migrated.ir.film.fps).toEqual({ num: 24, den: 1 });
    expect(validateSceneIR(migrated.ir).valid).toBe(true);
  });

  it("generates AI catalogue and TypeScript declarations from single component registry", () => {
    expect(listComponents().length).toBeGreaterThanOrEqual(17);
    const cat = generateAICatalogue();
    expect(cat.components.find((c) => c.tag === "h6-film")?.requiredAttributes).toContain("fps");
    const dts = generateTypeDeclarations();
    expect(dts).toContain('"h6-actor": HTMLElement;');
  });
});

describe("HTML6 Compiler, Strict Diagnostics & Security", () => {
  const VALID_HTML = `<!doctype html>
<html><body>
<h6-film id="demo" fps="24" width="1280" height="720" class="theme-anime">
  <h6-scene id="s1" duration="5s">
    <h6-layer kind="world">
      <h6-world id="w1" src="asset:village@1"></h6-world>
      <h6-actor id="hero" src="asset:hero@1" position="0 0 0"></h6-actor>
    </h6-layer>
    <h6-camera id="cam" target="hero" class="lens-50 shot-medium"></h6-camera>
    <h6-timeline>
      <h6-action target="hero" clip="walk" start="0s" end="5s"></h6-action>
      <h6-shot camera="cam" start="0s" end="5s" class="move-dolly-in"></h6-shot>
      <h6-dialogue actor="hero" start="1s" end="3s" src="asset:line01@1">Hello <b>world</b><script>alert(1)</script></h6-dialogue>
    </h6-timeline>
    <h6-layer kind="overlay"><h6-subtitle class="subtitle-bottom"></h6-subtitle></h6-layer>
  </h6-scene>
</h6-film>
</body></html>`;

  it("compiles valid declarative HTML6 with deterministic IR hash and sanitizes overlays", () => {
    const r1 = compileHtml6(VALID_HTML, { file: "demo.html" });
    const r2 = compileHtml6(VALID_HTML, { file: "demo.html" });
    expect(r1.ok).toBe(true);
    expect(r1.ir).toBeDefined();
    expect(r1.ir!.film.totalFrames).toBe(120);
    expect(r1.ir!.metadata.irHash).toBe(r2.ir!.metadata.irHash);
    expect(computeIRHash(r1.ir!)).toBe(r1.ir!.metadata.irHash);
    // Child <script> and HTML elements are excluded from dialogue text (never executed or leaked)
    expect(r1.ir!.scenes[0]!.timeline.dialogues[0]!.text).toBe("Hello");
    expect(r1.ir!.scenes[0]!.timeline.dialogues[0]!.text).not.toContain("alert");
    expect(sanitizeOverlayText("<img src=x onerror=alert(1)>Safe")).toBe("Safe");
  });

  it("rejects unknown attributes, duplicate IDs, dangling refs, and remote URLs with line numbers", () => {
    const badHtml = `<h6-film id="f1" fps="24" width="1280" height="720">
      <h6-scene id="s1" duration="2s">
        <h6-layer kind="world">
          <h6-actor id="hero" src="https://evil.example/hero.glb" bogus-attr="yes"></h6-actor>
          <h6-actor id="hero" src="asset:hero@1"></h6-actor>
        </h6-layer>
        <h6-camera id="c1" target="missing-actor"></h6-camera>
        <h6-timeline>
          <h6-shot camera="missing-cam" start="2s" end="1s"></h6-shot>
        </h6-timeline>
      </h6-scene>
    </h6-film>`;

    const res = compileHtml6(badHtml, { file: "bad.html", strict: true, offline: true });
    expect(res.ok).toBe(false);
    const codes = new Set(res.diagnostics.map((d) => d.code));
    expect(codes.has("H6_UNKNOWN_ATTR")).toBe(true);
    expect(codes.has("H6_DUPLICATE_ID")).toBe(true);
    expect(codes.has("H6_UNSAFE_ASSET_URI")).toBe(true);
    expect(codes.has("H6_DANGLING_REF")).toBe(true);
    expect(codes.has("H6_INVALID_RANGE")).toBe(true);
    expect(res.diagnostics.every((d) => (d.location?.line ?? 0) >= 1)).toBe(true);
  });

  it("fuzzes malformed HTML and fixture without throwing unhandled exceptions", () => {
    const broken = fs.readFileSync(path.resolve("fixtures/malformed/broken.html"), "utf8");
    const fuzzInputs = [
      broken,
      "",
      "<<<>>>",
      "<h6-film><h6-scene></h6-film>",
      `<h6-film id="a" fps="NaN" width="0" height="-5"><h6-scene id="s" duration="abc"></h6-scene></h6-film>`,
      `<h6-film id="a" fps="24" width="100" height="100"><h6-scene id="s" duration="1s"><h6-prop src="../../etc/passwd"></h6-prop></h6-scene></h6-film>`
    ];
    for (const input of fuzzInputs) {
      const res = compileHtml6(input, { strict: true, offline: true });
      expect(res.ok).toBe(false);
      expect(res.diagnostics.length).toBeGreaterThan(0);
    }
  });
});
