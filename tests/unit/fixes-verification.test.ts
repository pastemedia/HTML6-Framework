import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { compileHtml6 } from "@omega/html6-compiler";
import { evaluateFrame, evaluateSceneAtLocalFrame } from "@omega/html6-timeline";
import { retargetAnimationTracks, generateEnvelopeVisemesFromPCM } from "@omega/html6-actors";
import { mixFilmAudioOffline, synthesizeSpeechStemWav, decodeWav } from "@omega/html6-audio";
import { muxIvfContainer } from "@omega/html6-exporter";
import { createPreviewServer, PREVIEW_CSP, runCli } from "@omega/html6-cli";

describe("Comprehensive Audit Fixes Verification", () => {
  it("supports CSS --h6-* custom-property inheritance, compound/descendant/child/attribute selectors, and local <link rel=stylesheet>", () => {
    const html = `<!doctype html>
<html>
<head>
  <link rel="stylesheet" href="look.css">
  <style>
    h6-film { --h6-fog-density: 0.04; }
    #opening > h6-camera[data-role="lead"] { --h6-focal-length: 85mm; }
    #opening h6-actor#hero.emotion-happy { --h6-roughness: 0.25; --h6-metalness: 0.7; }
  </style>
</head>
<body>
  <h6-film id="css-cascade-test" fps="24" width="640" height="360">
    <h6-scene id="opening" duration="2s">
      <h6-layer kind="world">
        <h6-world id="village" src="asset:village@1"></h6-world>
        <h6-actor id="hero" src="asset:hero@1" class="emotion-happy"></h6-actor>
      </h6-layer>
      <h6-light id="key" class="light-golden-hour"></h6-light>
      <h6-camera id="cam" target="hero" data-role="lead" class="lens-35 shot-medium"></h6-camera>
      <h6-timeline>
        <h6-shot camera="cam" start="0s" end="2s"></h6-shot>
      </h6-timeline>
    </h6-scene>
  </h6-film>
</body>
</html>`;

    const res = compileHtml6(html, {
      offline: true,
      resolveStylesheet: (href) =>
        href === "look.css" ? `h6-film { --h6-theme: painterly; }` : undefined
    });
    expect(res.ok).toBe(true);
    const ir = res.ir!;
    expect(ir.film.theme).toBe("painterly");
    expect(ir.scenes[0]!.cameras[0]!.focalLengthMm).toBe(85);
    const state = evaluateFrame(ir, 0);
    expect(state.fogDensity).toBeCloseTo(0.04, 4);
    expect(state.objects["hero"]!.roughness).toBeCloseTo(0.25, 4);
    expect(state.objects["hero"]!.metalness).toBeCloseTo(0.7, 4);

    // Offline remote stylesheet must be blocked with an error diagnostic
    const remoteRes = compileHtml6(
      `<link rel="stylesheet" href="https://evil.example/a.css"><h6-film id="r" fps="24"><h6-scene id="s" duration="1s"><h6-camera id="c"></h6-camera><h6-timeline><h6-shot camera="c" start="0s" end="1s"></h6-shot></h6-timeline></h6-scene></h6-film>`,
      { offline: true }
    );
    expect(remoteRes.ok).toBe(false);
    expect(remoteRes.diagnostics.some((d) => d.code === "H6_UNSAFE_STYLESHEET")).toBe(true);
  });

  it("evaluates declarative <h6-prop physics='dynamic'> deterministically across forward & backward seeks", () => {
    const html = `<h6-film id="phys-test" fps="24" width="640" height="360">
      <h6-scene id="s1" duration="3s">
        <h6-layer kind="world">
          <h6-prop id="ball" src="asset:crate@1" position="0 4 0" physics="dynamic" mass="1" restitution="0.6" ground-y="0"></h6-prop>
        </h6-layer>
        <h6-camera id="c" target="ball"></h6-camera>
        <h6-timeline><h6-shot camera="c" start="0s" end="3s"></h6-shot></h6-timeline>
      </h6-scene>
    </h6-film>`;
    const res = compileHtml6(html);
    expect(res.ok).toBe(true);
    const f0 = evaluateFrame(res.ir!, 0);
    const f12 = evaluateFrame(res.ir!, 12);
    const f48 = evaluateFrame(res.ir!, 48);
    const f12Again = evaluateFrame(res.ir!, 12);

    expect(f0.objects["ball"]!.transform.position[1]).toBeCloseTo(4, 2);
    expect(f12.objects["ball"]!.transform.position[1]).toBeLessThan(3.0);
    expect(f48.objects["ball"]!.transform.position[1]).toBeGreaterThanOrEqual(0);
    expect(f12Again.objects["ball"]!.transform.position).toEqual(f12.objects["ball"]!.transform.position);
  });

  it("exposes dual-scene frame indices for crossfade transitions and evaluates local scenes cleanly", () => {
    const html = `<h6-film id="xfade" fps="24" width="640" height="360">
      <h6-scene id="s1" duration="2s">
        <h6-layer kind="world"><h6-actor id="a1" src="asset:hero@1"></h6-actor></h6-layer>
        <h6-camera id="c1" target="a1"></h6-camera>
        <h6-timeline><h6-shot camera="c1" start="0s" end="2s"></h6-shot></h6-timeline>
      </h6-scene>
      <h6-transition type="crossfade" duration="1s"></h6-transition>
      <h6-scene id="s2" duration="2s">
        <h6-layer kind="world"><h6-actor id="a2" src="asset:companion@1"></h6-actor></h6-layer>
        <h6-camera id="c2" target="a2"></h6-camera>
        <h6-timeline><h6-shot camera="c2" start="0s" end="2s"></h6-shot></h6-timeline>
      </h6-scene>
    </h6-film>`;
    const ir = compileHtml6(html).ir!;
    // s1 is 48 frames; 1s (24 frames) crossfade activates on frames [24..48) -> frame 36 is midpoint
    const mid = evaluateFrame(ir, 36);
    expect(mid.activeTransition).toBeDefined();
    expect(mid.activeTransition!.transition.type).toBe("crossfade");
    expect(mid.activeTransition!.progress).toBeGreaterThan(0.4);
    expect(mid.activeTransition!.progress).toBeLessThan(0.6);
    expect(mid.activeTransition!.fromSceneId).toBe("s1");
    expect(mid.activeTransition!.toSceneId).toBe("s2");
    const incoming = evaluateSceneAtLocalFrame(ir, ir.scenes[1]!, mid.activeTransition!.toSceneFrame, false);
    expect(incoming.sceneId).toBe("s2");
    expect(incoming.objects["a2"]).toBeDefined();
  });

  it("retargets Mixamo bone track names and generates offline envelope visemes with Manipuri warning", () => {
    const tracks = [
      { name: "mixamorig:Hips.position" },
      { name: "mixamorig:LeftArm.quaternion" },
      { name: "UnmappedCustomBone.rotation" }
    ];
    const retargeted = retargetAnimationTracks(tracks, {
      profile: "humanoid-v1",
      sourceToTarget: {
        "mixamorig:Hips": "Hips",
        "mixamorig:LeftArm": "LeftUpperArm"
      },
      missingStandardBones: []
    });
    expect(retargeted.retargetedCount).toBe(2);
    expect(retargeted.tracks[0]!.name).toBe("Hips.position");
    expect(retargeted.tracks[1]!.name).toBe("LeftUpperArm.quaternion");
    expect(retargeted.tracks[2]!.name).toBe("UnmappedCustomBone.rotation");

    const wav = synthesizeSpeechStemWav(1.5, 190, 7);
    const decoded = decodeWav(wav);
    const enResult = generateEnvelopeVisemesFromPCM(decoded.left, { sampleRate: decoded.sampleRate, lang: "en" });
    expect(enResult.track.cues.length).toBeGreaterThan(3);
    expect(enResult.diagnostics).toHaveLength(0);

    const mniResult = generateEnvelopeVisemesFromPCM(decoded.left, { sampleRate: decoded.sampleRate, lang: "mni" });
    expect(mniResult.track.cues.length).toBeGreaterThan(3);
    expect(mniResult.diagnostics.some((d) => d.message.includes("mni"))).toBe(true);
  });

  it("applies 3D spatial stereo panning and exact sub-range [startFrame, endFrame) audio slicing", async () => {
    const html = `<h6-film id="audio-spatial" fps="24" width="640" height="360">
      <h6-scene id="s1" duration="4s">
        <h6-layer kind="world">
          <h6-actor id="right-actor" src="asset:hero@1" position="4 0 0"></h6-actor>
        </h6-layer>
        <h6-camera id="cam" target="right-actor" position="0 1.5 5" look-at="0 1.5 0"></h6-camera>
        <h6-timeline>
          <h6-shot camera="cam" start="0s" end="4s"></h6-shot>
          <h6-dialogue actor="right-actor" start="0s" end="4s" src="asset:line01@1" spatial="true">Panned right</h6-dialogue>
        </h6-timeline>
      </h6-scene>
    </h6-film>`;
    const ir = compileHtml6(html).ir!;
    const speechBytes = synthesizeSpeechStemWav(4.0, 220, 11);

    // Full mix with spatial panning
    const full = await mixFilmAudioOffline(ir, {
      loadAudioBytes: async () => speechBytes
    });
    const decodedFull = decodeWav(full.wavBytes);
    let leftEnergy = 0;
    let rightEnergy = 0;
    for (let i = 0; i < decodedFull.left.length; i++) {
      leftEnergy += decodedFull.left[i]! ** 2;
      rightEnergy += decodedFull.right[i]! ** 2;
    }
    expect(rightEnergy).toBeGreaterThan(leftEnergy * 1.15);

    // Sub-range slice [24..48) -> exactly 1.0 second @ 48 kHz
    const sliced = await mixFilmAudioOffline(ir, {
      startFrame: 24,
      endFrame: 48,
      loadAudioBytes: async () => speechBytes
    });
    expect(sliced.durationSeconds).toBeCloseTo(1.0, 3);
    expect(sliced.pcm.length).toBe(48000);
  });

  it("muxes a valid VP9 IVF container with DKIF header and frame packets", () => {
    const pkt1 = new Uint8Array([0x82, 0x49, 0x83, 0x42, 0x01, 0x02]);
    const pkt2 = new Uint8Array([0x82, 0x49, 0x83, 0x42, 0x03, 0x04, 0x05]);
    const ivf = muxIvfContainer(
      [
        { data: pkt1, timestamp: 0 },
        { data: pkt2, timestamp: 1 }
      ],
      640,
      360,
      24,
      1,
      "VP90"
    );
    const sig = new TextDecoder().decode(ivf.subarray(0, 4));
    const fourcc = new TextDecoder().decode(ivf.subarray(8, 12));
    expect(sig).toBe("DKIF");
    expect(fourcc).toBe("VP90");
    expect(ivf.byteLength).toBe(32 + (12 + pkt1.byteLength) + (12 + pkt2.byteLength));
  });

  it("runs CLI sbom, content-addressed cache populate/verify/status/prune, and CSP-enforced preview server", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "html6-cli-fixes-"));
    try {
      // 1. CycloneDX 1.5 SBOM
      const sbomPath = path.join(tmpDir, "sbom.json");
      const sbomRes = await runCli(["sbom", "--out", sbomPath, "--json"]);
      expect(sbomRes.exitCode).toBe(0);
      const sbomDoc = JSON.parse(fs.readFileSync(sbomPath, "utf8")) as {
        bomFormat: string;
        specVersion: string;
        components: unknown[];
      };
      expect(sbomDoc.bomFormat).toBe("CycloneDX");
      expect(sbomDoc.specVersion).toBe("1.5");
      expect(sbomDoc.components.length).toBeGreaterThan(15);

      // 2. Content-addressed cache commands
      const cacheDir = path.join(tmpDir, "cache");
      const lockPath = path.resolve("fixtures/assets.lock.json");
      const pop = await runCli(["cache", "populate", lockPath, "--dir", cacheDir, "--json"]);
      expect(pop.exitCode).toBe(0);
      const ver = await runCli(["cache", "verify", lockPath, "--dir", cacheDir, "--json"]);
      expect(ver.exitCode).toBe(0);

      // Add a stray file and verify prune removes it
      fs.writeFileSync(path.join(cacheDir, "assets", "stale.bin"), "junk");
      const pruned = await runCli(["cache", "prune", lockPath, "--dir", cacheDir, "--json"]);
      expect(pruned.exitCode).toBe(0);
      expect((pruned.json as { removed: number }).removed).toBe(1);

      const status = await runCli(["cache", "status", lockPath, "--dir", cacheDir, "--json"]);
      expect(status.exitCode).toBe(0);
      expect((status.json as { cached: number; expected: number }).cached).toBe(
        (status.json as { expected: number }).expected
      );

      // 3. CSP-enforced preview server serving interactive player & runtime bundle
      const preview = createPreviewServer(path.resolve("examples/quick-start/film.html"));
      await new Promise<void>((resolve) => preview.server.listen(0, "127.0.0.1", resolve));
      const addr = preview.server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      try {
        const res = await fetch(`http://127.0.0.1:${port}/`);
        expect(res.status).toBe(200);
        expect(res.headers.get("content-security-policy")).toBe(PREVIEW_CSP);
        const body = await res.text();
        expect(body).toContain("/__h6/html6.min.js");
        expect(body).toContain("/__h6/scene.ir.json");

        const irRes = await fetch(`http://127.0.0.1:${port}/__h6/scene.ir.json`);
        expect(irRes.status).toBe(200);
        const irJson = (await irRes.json()) as { film: { id: string } };
        expect(irJson.film.id).toBe("quick-start-film");
      } finally {
        preview.server.close();
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
