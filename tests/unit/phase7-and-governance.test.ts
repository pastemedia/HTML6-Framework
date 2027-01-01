import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  bakeMultiBodyPhysics,
  createThreeWebGPUAdapter,
  evaluateSecondaryMotion,
  listRenderers,
  solveTwoBoneFootIK
} from "@omega/html6";
import { compileHtml6 } from "@omega/html6-compiler";
import { translateSceneIRToBlenderPython } from "@omega/html6-exporter";
import { runCli } from "@omega/html6-cli";
import {
  generateEd25519Keypair,
  signReleaseArtifacts,
  verifyReleaseManifest
} from "../../scripts/sign-release.js";

describe("Phase-7 Capabilities & Release Governance", () => {
  it("resolves deterministic multi-body sphere-sphere physics collisions at 120 Hz", () => {
    const fps = { num: 24, den: 1 } as const;
    const baked = bakeMultiBodyPhysics(
      [
        {
          id: "left-ball",
          mode: "dynamic",
          initialPosition: [-1.5, 1.0, 0],
          initialVelocity: [3.0, 0, 0],
          gravity: [0, 0, 0],
          mass: 1,
          restitution: 0.9,
          linearDamping: 0,
          radius: 0.5
        },
        {
          id: "right-ball",
          mode: "dynamic",
          initialPosition: [1.5, 1.0, 0],
          initialVelocity: [-3.0, 0, 0],
          gravity: [0, 0, 0],
          mass: 1,
          restitution: 0.9,
          linearDamping: 0,
          radius: 0.5
        }
      ],
      48,
      fps
    );

    const leftTrack = baked.get("left-ball")!;
    const rightTrack = baked.get("right-ball")!;
    // After collision (~0.33s -> frame 8), velocities must reverse cleanly and spheres must not pass through each other
    expect(leftTrack.frames[24]!.velocity[0]).toBeLessThan(-1.5);
    expect(rightTrack.frames[24]!.velocity[0]).toBeGreaterThan(1.5);
    expect(leftTrack.frames[24]!.position[0]).toBeLessThan(rightTrack.frames[24]!.position[0]);
  });

  it("solves analytical 2-bone Foot IK ground clamping and deterministic cloth/hair secondary motion", () => {
    const planted = solveTwoBoneFootIK([0, 0.72, 0], [0, -0.15, 0.1], 0.4, 0.4, 0);
    expect(planted.grounded).toBe(true);
    expect(planted.clampedFootPosition[1]).toBe(0);
    expect(planted.kneeBendRad).toBeGreaterThan(0.1);

    const a = evaluateSecondaryMotion(2.5, 42, [0.5, 0, 1.2]);
    const b = evaluateSecondaryMotion(2.5, 42, [0.5, 0, 1.2]);
    expect(a).toEqual(b);
  });

  it("registers the capability-negotiated WebGPU adapter alongside WebGL2 and Canvas2D", () => {
    const renderers = listRenderers();
    expect(renderers).toContain("webgpu");
    expect(renderers).toContain("webgl2");
    expect(renderers).toContain("canvas2d");

    const adapter = createThreeWebGPUAdapter();
    expect(typeof adapter.init).toBe("function");
    expect(typeof adapter.capabilities).toBe("function");
    adapter.dispose();
  });

  it("translates SceneIR into a headless Blender Python script with 36mm filmback & explicit fidelity report", async () => {
    const filmPath = path.resolve("examples/quick-start/film.html");
    const html = fs.readFileSync(filmPath, "utf8");
    const ir = compileHtml6(html).ir!;
    const lockfile = JSON.parse(fs.readFileSync(path.resolve("fixtures/assets.lock.json"), "utf8"));

    const translated = translateSceneIRToBlenderPython(ir, {
      outputFramesDir: "/tmp/blender-out",
      assetBaseDir: path.resolve("fixtures"),
      lockfile,
      startFrame: 0,
      endFrame: 12
    });
    expect(translated.script).toContain("import bpy");
    expect(translated.script).toContain("cam_data.sensor_width = 36.0");
    expect(translated.script).toContain("bpy.ops.import_scene.gltf");
    expect(translated.script).toContain("bpy.ops.render.render(animation=True)");
    expect(translated.fidelity.translatedObjects).toBeGreaterThanOrEqual(2);
    expect(translated.fidelity.translatedLights).toBeGreaterThanOrEqual(1);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "html6-blender-cli-"));
    try {
      const pyPath = path.join(tmpDir, "scene.py");
      const res = await runCli(["render", filmPath, "--blender-script", pyPath, "--start", "0", "--end", "6", "--json"]);
      expect(res.exitCode).toBe(0);
      expect(fs.existsSync(pyPath)).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("signs release artifacts with Ed25519 + SHA-256 and detects tampering", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "html6-sign-"));
    try {
      const f1 = path.join(tmpDir, "bundle.js");
      fs.writeFileSync(f1, "console.log('omega html6');");

      const { publicKeyPem, privateKeyPem } = generateEd25519Keypair();
      const manifest = signReleaseArtifacts([f1], privateKeyPem, publicKeyPem, tmpDir);
      expect(verifyReleaseManifest(manifest, tmpDir).ok).toBe(true);

      // Tamper with the artifact and confirm verification fails
      fs.writeFileSync(f1, "console.log('tampered');");
      const tampered = verifyReleaseManifest(manifest, tmpDir);
      expect(tampered.ok).toBe(false);
      expect(tampered.errors.some((e) => e.includes("SHA-256 mismatch"))).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
