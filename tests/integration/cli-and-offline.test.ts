import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCli } from "@omega/html6-cli";
import { AssetResolver, MemoryAssetBackend } from "@omega/html6-assets";
import type { AssetLockfile } from "@omega/html6-ir";

describe("CLI & Offline Asset Integrity Integration", () => {
  it("runs html6 doctor, init, validate, compile, pack, and inspect cleanly", async () => {
    const docRes = await runCli(["doctor", "--json"]);
    expect(docRes.exitCode).toBe(0);
    expect((docRes.json as { ok: boolean }).ok).toBe(true);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "html6-cli-test-"));
    try {
      const initRes = await runCli(["init", path.join(tmpDir, "proj"), "--json"]);
      expect(initRes.exitCode).toBe(0);
      const initFilm = path.join(tmpDir, "proj", "film.html");
      expect(fs.existsSync(initFilm)).toBe(true);

      const valInit = await runCli(["validate", initFilm, "--json"]);
      expect(valInit.exitCode).toBe(0);

      const valQuick = await runCli(["validate", path.resolve("examples/quick-start/film.html"), "--json"]);
      expect(valQuick.exitCode).toBe(0);
      expect((valQuick.json as { totalFrames: number }).totalFrames).toBe(240);

      const val60 = await runCli(["validate", path.resolve("examples/reference-short-60s/film.html"), "--json"]);
      expect(val60.exitCode).toBe(0);
      expect((val60.json as { totalFrames: number }).totalFrames).toBe(1440);

      const compDir = path.join(tmpDir, "compiled");
      const compRes = await runCli(["compile", path.resolve("examples/quick-start/film.html"), "--out", compDir, "--json"]);
      expect(compRes.exitCode).toBe(0);
      expect(fs.existsSync(path.join(compDir, "scene.ir.json"))).toBe(true);
      expect(fs.existsSync(path.join(compDir, "film.compiled.css"))).toBe(true);

      const aivPath = path.join(tmpDir, "quick-start.aiv");
      const packRes = await runCli(["pack", path.resolve("examples/quick-start/film.html"), "--output", aivPath, "--json"]);
      expect(packRes.exitCode).toBe(0);
      expect(fs.existsSync(aivPath)).toBe(true);

      const inspRes = await runCli(["inspect", aivPath, "--json"]);
      expect(inspRes.exitCode).toBe(0);
      expect((inspRes.json as { totalFrames: number; type: string }).type).toBe("aiv");
      expect((inspRes.json as { totalFrames: number }).totalFrames).toBe(240);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it("validates all 4 starter templates and enforces SHA-256 tamper detection on offline assets", async () => {
    const starters = [
      "examples/starters/dialogue/film.html",
      "examples/starters/product-ad/film.html",
      "examples/starters/educational-explainer/film.html",
      "examples/starters/animated-short/film.html"
    ];
    for (const s of starters) {
      const res = await runCli(["validate", path.resolve(s), "--json"]);
      expect(res.exitCode).toBe(0);
    }

    const lock = JSON.parse(fs.readFileSync(path.resolve("fixtures/assets.lock.json"), "utf8")) as AssetLockfile;
    const heroBytes = new Uint8Array(fs.readFileSync(path.resolve("fixtures/assets/hero.glb")));
    const backend = new MemoryAssetBackend({ "assets/hero.glb": heroBytes });
    const resolver = new AssetResolver(backend, lock);

    const loaded = await resolver.resolve("asset:hero@1", true);
    expect(loaded.bytes.byteLength).toBeGreaterThan(1000);

    // Tamper 1 byte -> SHA-256 check must fail
    const tampered = new Uint8Array(heroBytes);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1]! + 1) & 0xff;
    const badResolver = new AssetResolver(new MemoryAssetBackend({ "assets/hero.glb": tampered }), lock);
    await expect(badResolver.resolve("asset:hero@1", true)).rejects.toThrow(/SHA-256 mismatch/);
  });
});
