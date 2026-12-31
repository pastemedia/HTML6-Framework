import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compileHtml6, desugarShorthandHtml6, isShorthandHtml6 } from "@omega/html6-compiler";
import { BUILTIN_UTILITIES } from "@omega/html6-utilities";
import { bakePhysicsTrack, evaluateCubicBezier, evaluateFrame, sampleBakedPhysics } from "@omega/html6-timeline";
import { solveActorLookAt } from "@omega/html6-actors";
import { applyHighPassFilter, computeSpatialAudioParams, decodeWav, measureLoudness, synthesizeSpeechStemWav } from "@omega/html6-audio";
import { auditAssetLockfile, contentAddressedAssetPath } from "@omega/html6-assets";
import { repairSceneHtml, screenplayToHtml6 } from "@omega/html6-ai-sdk";
import { compareRgbaBuffers } from "@omega/html6-exporter";
import { runCli } from "@omega/html6-cli";
import type { AssetLockfile } from "@omega/html6-ir";

describe("Comprehensive Framework Capabilities", () => {
  it("desugars optional shorthand <film> markup to canonical <h6-*> and compiles cleanly", () => {
    const shorthand = `<!-- keep comment -->
<film id="short-test" fps="24" width="1280" height="720" class="theme-anime">
  <scene id="s1" duration="4s" weather="snow" grade="cool">
    <layer kind="world">
      <world src="asset:village@1" />
      <matte id="sky-bg" src="asset:village@1" depth="30" parallax="0.25" />
      <actor id="hero" src="asset:hero@1" position="0 0 0" />
    </layer>
    <light id="l1" class="light-neon" />
    <camera id="c1" target="hero" class="lens-35 shot-medium" />
    <timeline>
      <keyframe target="c1" property="focalLength" at="0s" value="35" easing="cubic" bezier="0.4 0 0.2 1" />
      <keyframe target="c1" property="focalLength" at="4s" value="85" />
      <shot camera="c1" start="0s" end="4s" class="move-dolly-in" />
    </timeline>
  </scene>
</film>`;

    expect(isShorthandHtml6(shorthand)).toBe(true);
    const desugared = desugarShorthandHtml6(shorthand);
    expect(desugared).toContain("<!-- keep comment -->");
    expect(desugared).toContain("<h6-film");
    expect(desugared).toContain("</h6-actor>");

    const res = compileHtml6(shorthand, { shorthand: true, strict: true, offline: true });
    expect(res.ok).toBe(true);
    expect(res.ir!.scenes[0]!.weather).toBe("snow");
    expect(res.ir!.scenes[0]!.colorGrade).toBe("cool");
    expect(res.ir!.scenes[0]!.timeline.keyframes?.length).toBe(2);

    // Evaluate keyframed focal length mid-scene with cubic-bezier curve
    const mid = evaluateFrame(res.ir!, 48);
    expect(mid.cameraOverrides.c1?.focalLengthMm).toBeGreaterThan(50);
    expect(mid.cameraOverrides.c1?.focalLengthMm).toBeLessThan(85);
    expect(evaluateCubicBezier(0.4, 0, 0.2, 1, 0.5)).toBeGreaterThan(0.5);
  });

  it("provides 120+ Bootstrap-style CSS utilities across all families", () => {
    expect(BUILTIN_UTILITIES.length).toBeGreaterThanOrEqual(120);
  });

  it("bakes deterministic rigid-body physics with O(1) repeatable checkpoints", () => {
    const fps = { num: 24, den: 1 };
    const trackA = bakePhysicsTrack(
      { id: "crate", initialPosition: [0, 4, 0], restitution: 0.5, groundY: 0, radius: 0.375 },
      72,
      fps
    );
    const trackB = bakePhysicsTrack(
      { id: "crate", initialPosition: [0, 4, 0], restitution: 0.5, groundY: 0, radius: 0.375 },
      72,
      fps
    );
    expect(sampleBakedPhysics(trackA, 36)).toEqual(sampleBakedPhysics(trackB, 36));
    expect(sampleBakedPhysics(trackA, 0).position[1]).toBe(4);
    expect(sampleBakedPhysics(trackA, 71).position[1]).toBeLessThan(1.5);
    expect(Object.keys(trackA.checkpoints).length).toBeGreaterThanOrEqual(3);
  });

  it("solves anatomical actor head look-at with clamping, 3D spatial audio, DSP high-pass, and loudness", () => {
    const aim = solveActorLookAt([0, 0, 0], 0, [1.5, 0, 1.5]);
    expect(aim.headYawDeg).toBeCloseTo(45, 1);
    expect(aim.inFrontOfActor).toBe(true);

    // Clamp extreme behind-actor angles safely to ±65°
    const extreme = solveActorLookAt([0, 0, 0], 0, [2, 0, -5]);
    expect(Math.abs(extreme.headYawDeg)).toBeLessThanOrEqual(65);

    // Spatial audio: emitter to camera's right (+X) pans right (+pan) and attenuates with distance
    const spRight = computeSpatialAudioParams([4, 0, 0], [0, 1.5, 5], [0, 1.5, 0]);
    expect(spRight.pan).toBeGreaterThan(0.3);
    expect(spRight.attenuationDb).toBeLessThan(0);

    const wav = synthesizeSpeechStemWav(1.0, 180, 42);
    const pcm = decodeWav(wav);
    const filtered = applyHighPassFilter(pcm, 80);
    const loudness = measureLoudness(filtered);
    expect(loudness.peakLinear).toBeGreaterThan(0.05);
    expect(loudness.clippedSamples).toBe(0);
  });

  it("audits asset lockfiles, compiles screenplays offline, repairs malformed markup, and compares golden frames", async () => {
    const lock = JSON.parse(fs.readFileSync(path.resolve("fixtures/assets.lock.json"), "utf8")) as AssetLockfile;
    const audit = auditAssetLockfile(lock);
    expect(audit.ok).toBe(true);
    expect(audit.totalAssets).toBeGreaterThanOrEqual(12);
    expect(contentAddressedAssetPath("a".repeat(64), "assets/hero.glb")).toBe(`assets/${"a".repeat(64)}.glb`);

    const script = fs.readFileSync(path.resolve("examples/starters/sample-screenplay.md"), "utf8");
    const directed = screenplayToHtml6(script);
    expect(directed.ok).toBe(true);
    expect(directed.scenes.length).toBe(2);
    expect(directed.html).toContain('weather="rain"');

    // Auto-repair shorthand + missing film attributes
    const brokenLlm = `<film><scene><actor id="a" src="asset:hero@1" /></scene></film>`;
    const repaired = repairSceneHtml(brokenLlm);
    expect(repaired.ok).toBe(true);
    expect(repaired.fixesApplied.length).toBeGreaterThanOrEqual(4);

    // Golden frame RGBA comparison
    const bufA = new Uint8Array([10, 20, 30, 255, 100, 110, 120, 255]);
    const bufB = new Uint8Array([10, 20, 30, 255, 102, 110, 120, 255]);
    expect(compareRgbaBuffers(bufA, bufA, 2, 1).identical).toBe(true);
    const diff = compareRgbaBuffers(bufA, bufB, 2, 1);
    expect(diff.identical).toBe(false);
    expect(diff.maxChannelDelta).toBe(2);
    expect(diff.psnrDb).toBeGreaterThan(40);

    // New CLI commands: screenplay, subtitles, audit, unpack
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "html6-comp-cli-"));
    try {
      const outFilm = path.join(tmpDir, "from-script.html");
      const scRes = await runCli(["screenplay", path.resolve("examples/starters/sample-screenplay.md"), "--out", outFilm, "--json"]);
      expect(scRes.exitCode).toBe(0);
      expect(fs.existsSync(outFilm)).toBe(true);

      const subRes = await runCli(["subtitles", path.resolve("examples/reference-short-60s/film.html"), "--format", "vtt", "--json"]);
      expect(subRes.exitCode).toBe(0);
      expect((subRes.json as { cueCount: number }).cueCount).toBeGreaterThanOrEqual(4);

      const audRes = await runCli(["audit", path.resolve("examples/starters/rainy-noir-keyframes/film.html"), "--json"]);
      expect(audRes.exitCode).toBe(0);
      expect((audRes.json as { ok: boolean }).ok).toBe(true);

      const aivPath = path.join(tmpDir, "packed.aiv");
      const packRes = await runCli(["pack", path.resolve("examples/quick-start/film.html"), "--output", aivPath, "--json"]);
      expect(packRes.exitCode).toBe(0);
      const unpackDir = path.join(tmpDir, "unpacked");
      const unpRes = await runCli(["unpack", aivPath, "--out", unpackDir, "--json"]);
      expect(unpRes.exitCode).toBe(0);
      expect(fs.existsSync(path.join(unpackDir, "film.html"))).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
