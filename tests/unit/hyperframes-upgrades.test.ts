import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  compileHtml6,
  expandHtml6Templates,
  sanitizeGraphicMarkup
} from "@omega/html6-compiler";
import { evaluateFrame } from "@omega/html6-timeline";
import { buildGraphicSvgDataUrl } from "@omega/html6-compositor";
import { runCli } from "@omega/html6-cli";

describe("HyperFrames-inspired upgrades: templates, includes, <h6-graphic>, and transparent alpha IR", () => {
  it("expands <h6-var>, data-h6-vars, CLI variable overrides, and nested <h6-include> with var-* overrides", () => {
    const partials: Record<string, string> = {
      "compositions/card.html": `
        <h6-scene id="sc-{{id}}" duration="2s">
          <h6-timeline>
            <h6-graphic id="g-{{id}}" preset="glass-card" start="0s" end="2s" title="{{title}}" subtitle="{{subtitle}}" accent="{{accent}}"></h6-graphic>
          </h6-timeline>
        </h6-scene>
      `
    };
    const html = `
      <h6-film id="tpl-demo" fps="24" width="1280" height="720" data-h6-vars='{"accent":"#ff00aa"}'>
        <h6-var name="year" value="2027"></h6-var>
        <h6-var name="subtitle" value="DEFAULT SUB"></h6-var>
        <h6-include src="compositions/card.html" var-id="one" var-title="HELLO {{year}}"></h6-include>
        <h6-include src="compositions/card.html" var-id="two" var-title="SECOND {{year}}" var-subtitle="OVERRIDE SUB"></h6-include>
      </h6-film>
    `;

    const compiled = compileHtml6(html, {
      variables: { year: "2028" },
      resolveInclude: (src) => partials[src]
    });
    expect(compiled.ok).toBe(true);
    expect(compiled.ir?.scenes).toHaveLength(2);
    expect(compiled.ir?.film.variables?.year).toBe("2028");
    expect(compiled.ir?.film.variables?.accent).toBe("#ff00aa");

    const g1 = compiled.ir?.scenes[0]?.graphics?.[0];
    const g2 = compiled.ir?.scenes[1]?.graphics?.[0];
    expect(g1?.id).toBe("g-one");
    expect(g1?.props.title).toBe("HELLO 2028");
    expect(g1?.props.subtitle).toBe("DEFAULT SUB");
    expect(g1?.props.accent).toBe("#ff00aa");

    expect(g2?.id).toBe("g-two");
    expect(g2?.props.title).toBe("SECOND 2028");
    expect(g2?.props.subtitle).toBe("OVERRIDE SUB");
  });

  it("blocks remote includes, path traversal, and recursive include cycles", () => {
    const traversal = expandHtml6Templates(
      `<h6-film id="x" fps="24" width="640" height="360"><h6-include src="../secrets.html"></h6-include></h6-film>`,
      { offline: true, resolveInclude: () => "<h6-scene id='s' duration='1s'></h6-scene>" }
    );
    expect(traversal.diagnostics.some((d) => d.code === "H6_UNSAFE_INCLUDE")).toBe(true);

    const remote = expandHtml6Templates(
      `<h6-film id="x" fps="24" width="640" height="360"><h6-include src="https://evil.example/a.html"></h6-include></h6-film>`,
      { offline: true, resolveInclude: () => "<h6-scene id='s' duration='1s'></h6-scene>" }
    );
    expect(remote.diagnostics.some((d) => d.code === "H6_UNSAFE_INCLUDE")).toBe(true);

    const cycle = expandHtml6Templates(
      `<h6-film id="x" fps="24" width="640" height="360"><h6-include src="a.html"></h6-include></h6-film>`,
      {
        offline: true,
        resolveInclude: (s) => (s === "a.html" ? '<h6-include src="b.html"></h6-include>' : '<h6-include src="a.html"></h6-include>')
      }
    );
    expect(cycle.diagnostics.some((d) => d.code === "H6_INCLUDE_CYCLE")).toBe(true);
  });

  it("sanitizes <h6-graphic> markup against XSS and evaluates frame-accurate progress & SVG presets", () => {
    const dirty = `<div onclick="alert(1)" style="background:url(https://evil.example/x.png)"><script>alert(2)</script><iframe src="https://evil.example"></iframe><a href="javascript:alert(3)">{{count}}</a><span>SAFE</span></div>`;
    const clean = sanitizeGraphicMarkup(dirty, true);
    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("<iframe");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("javascript:");
    expect(clean).not.toContain("evil.example");
    expect(clean).toContain("{{count}}");
    expect(clean).toContain("SAFE");

    const html = `
      <h6-film id="gfx-test" fps="24" width="1280" height="720" transparent="true">
        <h6-scene id="s1" duration="2s">
          <h6-timeline>
            <h6-graphic id="g-stat" preset="stat-counter" start="0s" end="2s" from="0" to="2027" unit="+" title="MILESTONE"></h6-graphic>
            <h6-graphic id="g-custom" preset="custom" start="0.5s" end="1.5s" from="10" to="110">
              <div style="color:#fff">Progress {{percent}} ({{count}})</div>
            </h6-graphic>
          </h6-timeline>
        </h6-scene>
      </h6-film>
    `;
    const compiled = compileHtml6(html);
    expect(compiled.ok).toBe(true);
    expect(compiled.ir?.film.transparent).toBe(true);

    // Frame 0: only g-stat is active
    const f0 = evaluateFrame(compiled.ir!, 0);
    expect(f0.activeGraphics).toHaveLength(1);
    expect(f0.activeGraphics[0]?.graphic.id).toBe("g-stat");
    expect(f0.activeGraphics[0]?.progress).toBeCloseTo(0, 4);

    // Frame 24 (1.0s): both g-stat (progress ~0.5) and g-custom (progress ~0.5) are active
    const f24 = evaluateFrame(compiled.ir!, 24);
    expect(f24.activeGraphics).toHaveLength(2);
    const statItem = f24.activeGraphics.find((g) => g.graphic.id === "g-stat")!;
    const customItem = f24.activeGraphics.find((g) => g.graphic.id === "g-custom")!;
    expect(statItem.progress).toBeCloseTo(0.5, 1);
    expect(customItem.progress).toBeCloseTo(0.5, 1);

    const statUrl = buildGraphicSvgDataUrl(statItem, 1280, 720);
    expect(statUrl.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    const decodedStat = decodeURIComponent(statUrl.split(",")[1]!);
    expect(decodedStat).toContain("--h6-t:");
    expect(decodedStat).toContain("MILESTONE");

    const customUrl = buildGraphicSvgDataUrl(customItem, 1280, 720);
    const decodedCustom = decodeURIComponent(customUrl.split(",")[1]!);
    expect(decodedCustom).toContain("Progress 52%");
  });

  it("supports CLI --var and --transparent flags with modular <h6-include> films", async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "html6-cli-vars-"));
    try {
      const res = await runCli([
        "inspect",
        "examples/new-year-2027/film.html",
        "--var", "year=2030",
        "--var", "headline=HELLO 2030",
        "--transparent",
        "--json"
      ]);
      expect(res.exitCode).toBe(0);
      const data = res.json as {
        transparent: boolean;
        variables: Record<string, string>;
        scenes: Array<{ id: string; graphics: number }>;
      };
      expect(data.transparent).toBe(true);
      expect(data.variables.year).toBe("2030");
      expect(data.variables.headline).toBe("HELLO 2030");
      expect(data.scenes).toHaveLength(3);
      expect(data.scenes.reduce((s, x) => s + x.graphics, 0)).toBeGreaterThanOrEqual(7);

      const compileRes = await runCli([
        "compile",
        "examples/new-year-2027/overlay-transparent.html",
        "--out", tmpDir,
        "--json"
      ]);
      expect(compileRes.exitCode).toBe(0);
      const irJson = JSON.parse(fs.readFileSync(path.join(tmpDir, "scene.ir.json"), "utf8")) as {
        film: { transparent?: boolean };
      };
      expect(irJson.film.transparent).toBe(true);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
