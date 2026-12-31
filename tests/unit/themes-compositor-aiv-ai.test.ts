import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { listThemes, defaultThemeRegistry } from "@omega/html6-themes";
import {
  BoundedPassCache,
  buildRenderGraphPlan,
  computePassCacheKey,
  computeTiledViewports
} from "@omega/html6-compositor";
import { compileHtml6 } from "@omega/html6-compiler";
import { packAivArchive, unpackAivArchive } from "@omega/html6-aiv";
import { Html6AIToolbox } from "@omega/html6-ai-sdk";
import { AssetResolver, MemoryAssetBackend } from "@omega/html6-assets";
import type { AssetLockfile } from "@omega/html6-ir";

describe("Themes & Render Graph Compositor", () => {
  it("provides all 6 theme packs and validates asset compatibility", () => {
    const ids = listThemes().map((t) => t.id);
    expect(ids).toEqual(expect.arrayContaining(["semiflat", "anime", "painterly", "monoline", "clay", "pbr"]));
    const pbrCheck = defaultThemeRegistry.checkAssetCompatibility("pbr", {
      id: "hero",
      version: "1",
      kind: "actor",
      path: "assets/hero.glb",
      sha256: "0".repeat(64),
      size: 100,
      license: "MIT",
      materialProfile: "toon"
    });
    expect(pbrCheck.compatible).toBe(false);
    expect(pbrCheck.warning).toBeDefined();
  });

  it("builds pass DAG, computes tiled overlap viewports, and enforces LRU pass cache budget", () => {
    const plan = buildRenderGraphPlan({ width: 1920, height: 1080, quality: "high", shadowsEnabled: true, aovs: ["depth", "alpha"] });
    expect(plan.passes.map((p) => p.kind)).toEqual(["shadow", "opaque", "transparent", "effects", "tonemap", "overlay"]);
    expect(plan.estimatedVramBytes).toBeGreaterThan(0);

    const tiles = computeTiledViewports(3840, 2160, 1024, 32);
    expect(tiles.length).toBe(12); // 4x3 tiles
    expect(tiles[0]!.overlapPx).toBe(32);

    const k1 = computePassCacheKey({
      geometryHash: "g1", materialHash: "m1", cameraHash: "c1", lightingHash: "l1",
      timeDependencyHash: "t0", rendererId: "three-webgl2", quality: "high"
    });
    const k2 = computePassCacheKey({
      geometryHash: "g1", materialHash: "m1", cameraHash: "c2", lightingHash: "l1",
      timeDependencyHash: "t0", rendererId: "three-webgl2", quality: "high"
    });
    expect(k1).not.toBe(k2);

    const cache = new BoundedPassCache<string>(100);
    cache.set("a", "1", 60);
    cache.set("b", "2", 60);
    expect(cache.get("a")).toBeUndefined(); // evicted to preserve 100-byte budget
    expect(cache.get("b")).toBe("2");
  });
});

describe("Secure AIV Packaging & AI SDK", () => {
  it("packs & unpacks verified .aiv archives and blocks untrusted film.js by default", () => {
    const html = fs.readFileSync(path.resolve("examples/quick-start/film.html"), "utf8");
    const compiled = compileHtml6(html);
    const lock = JSON.parse(fs.readFileSync(path.resolve("fixtures/assets.lock.json"), "utf8")) as AssetLockfile;

    const assetFiles: Record<string, Uint8Array> = {};
    for (const ref of compiled.ir!.assets) {
      const key = ref.uri.replace(/^asset:/, "");
      const entry = lock.assets[key]!;
      assetFiles[entry.path] = new Uint8Array(fs.readFileSync(path.resolve("fixtures", entry.path)));
    }

    const packed = packAivArchive({
      filmHtml: html,
      filmCss: compiled.compiledCss,
      filmJs: "console.log('untrusted');",
      trustedScript: false,
      ir: compiled.ir!,
      lockfile: lock,
      assetFiles
    });

    const unpacked = unpackAivArchive(packed.bytes);
    expect(unpacked.manifest.filmId).toBe("quick-start-film");
    expect(unpacked.scriptBlocked).toBe(true);
    expect(unpacked.filmJs).toBeUndefined();
    expect(unpacked.ir.film.totalFrames).toBe(240);
  });

  it("rejects Zip Slip path traversal and ratio archive bombs", () => {
    const zipSlip = new Uint8Array(fs.readFileSync(path.resolve("fixtures/malformed/zip-slip.aiv")));
    expect(() => unpackAivArchive(zipSlip)).toThrow(/Zip Slip|traversal/i);

    const ratioBomb = new Uint8Array(fs.readFileSync(path.resolve("fixtures/malformed/ratio-bomb.aiv")));
    expect(() => unpackAivArchive(ratioBomb)).toThrow(/Archive bomb/i);
  });

  it("executes AI SDK tools, preserves unknown fields during patchScene, and gates export approval", async () => {
    const lock = JSON.parse(fs.readFileSync(path.resolve("fixtures/assets.lock.json"), "utf8")) as AssetLockfile;
    const resolver = new AssetResolver(new MemoryAssetBackend(), lock);
    const toolbox = new Html6AIToolbox({ assetResolver: resolver });

    expect(toolbox.listTools()).toHaveLength(7);
    expect(toolbox.listComponents().components.length).toBeGreaterThanOrEqual(17);
    const foundActors = toolbox.searchAssets("hero", "actor");
    expect(foundActors[0]?.uri).toBe("asset:hero@1");

    const src = `<!-- keep comment --><h6-film id="f" fps="24" width="1280" height="720"><h6-scene id="s" duration="2s"><h6-actor id="hero" src="asset:hero@1" position="0 0 0" data-director-note="keep-me"></h6-actor></h6-scene></h6-film>`;
    const patched = toolbox.patchScene(src, [
      { op: "setAttribute", elementId: "hero", name: "position", value: "1 0 2" },
      { op: "addClass", elementId: "hero", className: "emotion-happy" }
    ]);
    expect(patched.errors).toHaveLength(0);
    expect(patched.html).toContain("<!-- keep comment -->");
    expect(patched.html).toContain('data-director-note="keep-me"');
    expect(patched.html).toContain('position="1 0 2"');
    expect(patched.html).toContain('class="emotion-happy"');

    const inspected = toolbox.inspectFrame(patched.html, 12);
    expect(inspected.ok).toBe(true);
    expect(inspected.state?.objects.hero?.transform.position).toEqual([1, 0, 2]);

    await expect(toolbox.exportFilm(patched.html, "mp4", "./out.mp4", false)).rejects.toThrow(/Approval required/i);
  });
});
