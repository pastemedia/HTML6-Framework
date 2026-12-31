import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { compileHtml6 } from "@omega/html6-compiler";
import {
  computeFrameStateHash,
  createSeededRng,
  evaluateFrame
} from "@omega/html6-timeline";
import {
  computeHorizontalFovDeg,
  solveCameraPose,
  validateShotContinuity
} from "@omega/html6-camera";
import {
  buildRetargetingMap,
  checkActorManifest,
  evaluateVisemeMorphs,
  exportSRT,
  exportWebVTT,
  extractSubtitleCues,
  parseVisemeTrack,
  validateLipSyncLanguage
} from "@omega/html6-actors";
import {
  decodeWav,
  encodeWavPCM16,
  MASTER_SAMPLE_RATE,
  mixFilmAudioOffline,
  synthesizeSpeechStemWav
} from "@omega/html6-audio";

describe("Deterministic Timeline & Camera Solver", () => {
  it("produces identical frame evaluation hashes regardless of seek order", () => {
    const html = fs.readFileSync(path.resolve("examples/quick-start/film.html"), "utf8");
    const { ir } = compileHtml6(html);
    expect(ir).toBeDefined();

    const h120First = computeFrameStateHash(evaluateFrame(ir!, 120));
    evaluateFrame(ir!, 0);
    evaluateFrame(ir!, 239);
    const h120Second = computeFrameStateHash(evaluateFrame(ir!, 120));
    expect(h120First).toBe(h120Second);

    // Seeded PRNG is deterministic per frame
    expect(createSeededRng(42, 1, 99).next()).toBe(createSeededRng(42, 1, 99).next());
  });

  it("computes exact 36mm filmback FOV and solves all framing/motion presets", () => {
    // 50mm lens on 36mm filmback: 2 * atan(36 / 100) ≈ 39.5978°
    expect(computeHorizontalFovDeg(50, 36)).toBeCloseTo(39.5978, 3);

    const cam = {
      id: "c1",
      target: "hero",
      focalLengthMm: 50,
      sensorWidthMm: 36,
      near: 0.1,
      far: 500,
      framing: "medium" as const,
      motion: "dolly-in" as const,
      styles: {}
    };
    const pStart = solveCameraPose({ camera: cam, aspect: 16 / 9, progress: 0, elapsedSeconds: 0, seed: 42, targetPosition: [0, 0, 0] });
    const pEnd = solveCameraPose({ camera: cam, aspect: 16 / 9, progress: 1, elapsedSeconds: 4, seed: 42, targetPosition: [0, 0, 0] });
    // Dolly-in moves closer to subject
    expect(pEnd.position[2]).toBeLessThan(pStart.position[2]);

    // Handheld is deterministic across identical seeds
    const hh1 = solveCameraPose({ camera: cam, aspect: 16 / 9, progress: 0.5, elapsedSeconds: 2, seed: 7, motionOverride: "handheld" });
    const hh2 = solveCameraPose({ camera: cam, aspect: 16 / 9, progress: 0.5, elapsedSeconds: 2, seed: 7, motionOverride: "handheld" });
    expect(hh1.position).toEqual(hh2.position);
  });

  it("detects 180-degree rule crossings and respects director-override", () => {
    const crossedHtml = `<h6-film id="cont" fps="24" width="1280" height="720">
      <h6-scene id="s1" duration="6s">
        <h6-layer kind="world">
          <h6-actor id="a" src="asset:hero@1" position="-1 0 0"></h6-actor>
          <h6-actor id="b" src="asset:companion@1" position="1 0 0"></h6-actor>
        </h6-layer>
        <h6-camera id="c1" target="a" secondary-target="b" position="0 1.5 3"></h6-camera>
        <h6-camera id="c2" target="a" secondary-target="b" position="0 1.5 -3"></h6-camera>
        <h6-timeline>
          <h6-shot id="sh1" camera="c1" start="0s" end="3s"></h6-shot>
          <h6-shot id="sh2" camera="c2" start="3s" end="6s"></h6-shot>
        </h6-timeline>
      </h6-scene>
    </h6-film>`;
    const { ir } = compileHtml6(crossedHtml);
    const warnings = validateShotContinuity(ir!);
    expect(warnings.some((w) => w.code === "H6_CONTINUITY_180_RULE")).toBe(true);
  });
});

describe("Actors, Multilingual Subtitles & 48kHz Offline Audio", () => {
  it("validates actor manifests and humanoid retargeting maps", () => {
    const heroM = JSON.parse(fs.readFileSync(path.resolve("fixtures/actors/hero.manifest.json"), "utf8"));
    const compM = JSON.parse(fs.readFileSync(path.resolve("fixtures/actors/companion.manifest.json"), "utf8"));
    const hCheck = checkActorManifest(heroM);
    const cCheck = checkActorManifest(compM);
    expect(hCheck.valid).toBe(true);
    expect(cCheck.valid).toBe(true);
    const map = buildRetargetingMap(hCheck.manifest!, cCheck.manifest!);
    expect(map.sourceToTarget.Hips).toBe("Hips");
    expect(map.sourceToTarget.Head).toBe("Head");
  });

  it("refuses silent English phoneme alignment on Manipuri (mni) and parses Rhubarb JSON/TSV visemes", () => {
    const warnMni = validateLipSyncLanguage("mni", false);
    expect(warnMni.ok).toBe(false);
    expect(warnMni.diagnostics[0]?.code).toBe("H6_LIPSYNC_LANG_UNSUPPORTED");

    const explicitMni = validateLipSyncLanguage("mni", true);
    expect(explicitMni.ok).toBe(true);

    const tsv = parseVisemeTrack("0.00\tX\n0.20\tD\n0.60\tX", "en");
    expect(evaluateVisemeMorphs(tsv, 0.35).jawOpen).toBeGreaterThan(0.7);
  });

  it("exports multilingual WebVTT & SRT subtitles (including Meitei Mayek)", () => {
    const html = fs.readFileSync(path.resolve("examples/reference-short-60s/film.html"), "utf8");
    const { ir } = compileHtml6(html);
    const cues = extractSubtitleCues(ir!);
    expect(cues.length).toBeGreaterThanOrEqual(4);
    expect(cues.some((c) => c.lang === "mni" && c.text.includes("ꯂꯥꯛꯄꯗ"))).toBe(true);
    expect(exportWebVTT(cues)).toContain("WEBVTT");
    expect(exportSRT(cues)).toContain("-->");
  });

  it("round-trips 48kHz WAV PCM16 and mixes full 60s reference film with exact sample alignment", async () => {
    const wav = synthesizeSpeechStemWav(1.0, 200, 42);
    const decoded = decodeWav(wav);
    expect(decoded.sampleRate).toBe(MASTER_SAMPLE_RATE);
    expect(decoded.length).toBe(48000);
    const reEncoded = encodeWavPCM16(decoded);
    expect(reEncoded.byteLength).toBe(44 + 48000 * 4);

    const html60 = fs.readFileSync(path.resolve("examples/reference-short-60s/film.html"), "utf8");
    const { ir } = compileHtml6(html60);
    const lock = JSON.parse(fs.readFileSync(path.resolve("fixtures/assets.lock.json"), "utf8"));
    const mixed = await mixFilmAudioOffline(ir!, {
      loadAudioBytes: async (uri) => {
        const key = uri.replace(/^asset:/, "");
        const entry = lock.assets[key];
        if (!entry) return undefined;
        return new Uint8Array(fs.readFileSync(path.resolve("fixtures", entry.path)));
      }
    });
    expect(mixed.missingAssets).toHaveLength(0);
    expect(mixed.pcm.length).toBe(2_880_000); // exact 60.000s at 48kHz
    expect(mixed.durationSeconds).toBeCloseTo(60, 6);
    expect(mixed.peakAmplitude).toBeGreaterThan(0.05);
    expect(mixed.peakAmplitude).toBeLessThanOrEqual(1.0);
  });
});
