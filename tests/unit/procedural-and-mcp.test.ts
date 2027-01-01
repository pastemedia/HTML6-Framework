import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import { compileHtml6 } from "@omega/html6-compiler";
import { evaluateFrame } from "@omega/html6-timeline";
import { lookupUtility } from "@omega/html6-utilities";
import { BACKDROP_PRESETS, getBackdropPresetIndex, STUDIO_MATERIAL_PRESETS } from "@omega/html6-renderer-three";
import {
  Html6McpServer,
  MCP_BACKDROP_PRESETS,
  MCP_MATERIAL_PRESETS,
  MCP_PROTOCOL_VERSION,
  runStdioMcpServer
} from "@omega/html6-mcp";

function buildBackdropFilm(preset: string, matClass = "mat-holographic"): string {
  return `
    <h6-film id="test_shader_film" fps="24" width="640" height="360" seed="99" theme="pbr">
      <h6-scene id="s1" duration="2s">
        <h6-backdrop id="bg1" preset="${preset}" color="#080c1f" accent="#38bdf8" speed="1.2" intensity="1.1" scale="1.25" opacity="0.95"></h6-backdrop>
        <h6-prop id="orb" src="procedural-sphere.glb" class="${matClass}" position="0 0 0"></h6-prop>
        <h6-camera id="c1" position="0 1.2 4" look-at="0 0.7 0"></h6-camera>
        <h6-timeline>
          <h6-shot camera="c1" start="0s" end="2s" motion="static"></h6-shot>
        </h6-timeline>
      </h6-scene>
    </h6-film>
  `;
}

describe("Procedural GLSL Backdrops (<h6-backdrop>)", () => {
  it("compiles all 7 zero-asset backdrop presets strictly and exposes them on EvaluatedFrameState", () => {
    expect(BACKDROP_PRESETS).toEqual([
      "portal",
      "constellation",
      "warp-field",
      "aurora",
      "liquid",
      "crt",
      "sunset-waves"
    ]);

    for (let i = 0; i < BACKDROP_PRESETS.length; i++) {
      const preset = BACKDROP_PRESETS[i]!;
      expect(getBackdropPresetIndex(preset)).toBe(i);

      const compiled = compileHtml6(buildBackdropFilm(preset), { strict: true, offline: true });
      expect(compiled.ok, `preset ${preset} failed: ${JSON.stringify(compiled.diagnostics)}`).toBe(true);
      expect(compiled.ir).toBeDefined();

      const scene = compiled.ir!.scenes[0]!;
      expect(scene.backdrop?.preset).toBe(preset);
      expect(scene.backdrop?.color).toBe("#080c1f");
      expect(scene.backdrop?.accent).toBe("#38bdf8");
      expect(scene.backdrop?.speed).toBeCloseTo(1.2, 5);
      expect(scene.backdrop?.intensity).toBeCloseTo(1.1, 5);
      expect(scene.backdrop?.scale).toBeCloseTo(1.25, 5);
      expect(scene.backdrop?.opacity).toBeCloseTo(0.95, 5);

      const frameState = evaluateFrame(compiled.ir!, 12);
      expect(frameState.backdrop?.preset).toBe(preset);
    }
  });

  it("rejects unknown backdrop preset enums in strict mode", () => {
    const compiled = compileHtml6(buildBackdropFilm("nonexistent-shader"), { strict: true, offline: true });
    expect(compiled.ok).toBe(false);
    expect(compiled.diagnostics.some((d) => d.code === "H6_INVALID_ENUM")).toBe(true);
  });
});

describe("Procedural Studio Materials (.mat-*)", () => {
  it("resolves all 5 studio material utilities and prefixed variants through CSS cascade and evaluator", () => {
    const cases: Array<{ cls: string; expected: (typeof STUDIO_MATERIAL_PRESETS)[number] }> = [
      { cls: "mat-glass", expected: "glass" },
      { cls: "mat-holographic", expected: "holographic" },
      { cls: "mat-chrome", expected: "chrome" },
      { cls: "mat-halftone", expected: "halftone" },
      { cls: "mat-wireframe-glow", expected: "wireframe-glow" }
    ];

    for (const { cls, expected } of cases) {
      expect(lookupUtility(cls)?.declarations["--h6-material-preset"]).toBe(expected);
      expect(lookupUtility(`h6-${cls}`)?.declarations["--h6-material-preset"]).toBe(expected);

      const compiled = compileHtml6(buildBackdropFilm("aurora", `h6-${cls}`), { strict: true, offline: true });
      expect(compiled.ok).toBe(true);
      const state = evaluateFrame(compiled.ir!, 6);
      expect(state.objects.orb?.materialPreset).toBe(expected);
    }
  });
});

describe("Local HTML6 MCP Server (@omega/html6-mcp)", () => {
  it("handles initialize, ping, tools/list, resources/list, and resources/read", async () => {
    const server = new Html6McpServer();

    const initRes = await server.handleMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    expect(initRes?.error).toBeUndefined();
    const initResult = initRes?.result as { protocolVersion: string; serverInfo: { name: string } };
    expect(initResult.protocolVersion).toBe(MCP_PROTOCOL_VERSION);
    expect(initResult.serverInfo.name).toBe("@omega/html6-mcp");

    const notifRes = await server.handleMessage({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(notifRes).toBeNull();

    const pingRes = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "ping" });
    expect(pingRes?.result).toEqual({});

    const toolsRes = await server.handleMessage({ jsonrpc: "2.0", id: 3, method: "tools/list" });
    const tools = (toolsRes?.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    expect(tools).toEqual([
      "list_components",
      "list_utilities",
      "validate_film",
      "compile_film",
      "inspect_frame",
      "patch_scene",
      "render_frame"
    ]);

    const resList = await server.handleMessage({ jsonrpc: "2.0", id: 4, method: "resources/list" });
    const uris = (resList?.result as { resources: Array<{ uri: string }> }).resources.map((r) => r.uri);
    expect(uris).toContain("html6://catalog/components");
    expect(uris).toContain("html6://catalog/backdrops");
    expect(uris).toContain("html6://catalog/materials");

    const readBackdrops = await server.handleMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "resources/read",
      params: { uri: "html6://catalog/backdrops" }
    });
    const text = (readBackdrops?.result as { contents: Array<{ text: string }> }).contents[0]!.text;
    const parsed = JSON.parse(text) as { presets: typeof MCP_BACKDROP_PRESETS };
    expect(parsed.presets.length).toBe(MCP_BACKDROP_PRESETS.length);
  });

  it("executes list_components, list_utilities, validate_film, compile_film, inspect_frame, patch_scene, and render_frame", async () => {
    const fakePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const server = new Html6McpServer({
      renderFrameImpl: async ({ frame, width, height }) => ({
        outputPath: `/tmp/frame_${frame}.png`,
        width: width ?? 640,
        height: height ?? 360,
        elapsedMs: 12,
        pngBytes: fakePng
      })
    });

    const html = buildBackdropFilm("constellation", "mat-glass");

    const listComp = await server.handleMessage({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "list_components", arguments: {} }
    });
    const compPayload = JSON.parse(
      (listComp?.result as { content: Array<{ text: string }> }).content[0]!.text
    ) as { components: Array<{ tag: string }>; materials: typeof MCP_MATERIAL_PRESETS };
    expect(compPayload.components.some((c) => c.tag === "h6-backdrop")).toBe(true);
    expect(compPayload.materials.length).toBe(5);

    const listUtil = await server.handleMessage({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: { name: "list_utilities", arguments: { family: "material", query: "holo" } }
    });
    const utilPayload = JSON.parse(
      (listUtil?.result as { content: Array<{ text: string }> }).content[0]!.text
    ) as { utilities: Array<{ className: string }> };
    expect(utilPayload.utilities.map((u) => u.className)).toEqual(["mat-holographic"]);

    const valRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: { name: "validate_film", arguments: { html } }
    });
    const valPayload = JSON.parse((valRes?.result as { content: Array<{ text: string }> }).content[0]!.text) as {
      ok: boolean;
      scenes: Array<{ backdrop: string }>;
    };
    expect(valPayload.ok).toBe(true);
    expect(valPayload.scenes[0]?.backdrop).toBe("constellation");

    const inspectRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 13,
      method: "tools/call",
      params: { name: "inspect_frame", arguments: { html, frame: 10 } }
    });
    const inspectPayload = JSON.parse(
      (inspectRes?.result as { content: Array<{ text: string }> }).content[0]!.text
    ) as { ok: boolean; frameHash: string; state: { backdrop: { preset: string }; objects: { orb: { materialPreset: string } } } };
    expect(inspectPayload.ok).toBe(true);
    expect(inspectPayload.frameHash.length).toBe(64);
    expect(inspectPayload.state.backdrop.preset).toBe("constellation");
    expect(inspectPayload.state.objects.orb.materialPreset).toBe("glass");

    const patchRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 14,
      method: "tools/call",
      params: {
        name: "patch_scene",
        arguments: {
          html,
          ops: [{ op: "setAttribute", elementId: "bg1", name: "preset", value: "warp-field" }]
        }
      }
    });
    const patchPayload = JSON.parse(
      (patchRes?.result as { content: Array<{ text: string }> }).content[0]!.text
    ) as { html: string; applied: number };
    expect(patchPayload.applied).toBe(1);
    expect(patchPayload.html).toContain('preset="warp-field"');

    const renderRes = await server.handleMessage({
      jsonrpc: "2.0",
      id: 15,
      method: "tools/call",
      params: { name: "render_frame", arguments: { html, frame: 5, width: 320, height: 180 } }
    });
    const renderContent = (renderRes?.result as { content: Array<{ type: string; text?: string; data?: string; mimeType?: string }> }).content;
    expect(renderContent).toHaveLength(2);
    expect(renderContent[1]?.type).toBe("image");
    expect(renderContent[1]?.mimeType).toBe("image/png");
    expect(renderContent[1]?.data).toBe(Buffer.from(fakePng).toString("base64"));
  });

  it("blocks path traversal on render_frame filmPath", async () => {
    const server = new Html6McpServer({ projectRoot: "/tmp/safe-root" });
    const res = await server.handleMessage({
      jsonrpc: "2.0",
      id: 99,
      method: "tools/call",
      params: { name: "render_frame", arguments: { filmPath: "../../etc/passwd", frame: 0 } }
    });
    expect(res?.error?.message).toMatch(/Unsafe filmPath|Path traversal/i);
  });

  it("communicates cleanly over stdio newline-delimited and Content-Length JSON-RPC transports", async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.on("data", (c) => chunks.push(c.toString("utf8")));

    const { stop } = runStdioMcpServer({ input, output });
    input.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }) + "\n");
    await new Promise((r) => setTimeout(r, 30));

    const lineResp = JSON.parse(chunks.join("").trim()) as { id: number; result: Record<string, unknown> };
    expect(lineResp.id).toBe(1);
    expect(lineResp.result).toEqual({});

    chunks.length = 0;
    const body = JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    input.write(`Content-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`);
    await new Promise((r) => setTimeout(r, 30));

    const rawFramed = chunks.join("");
    expect(rawFramed.startsWith("Content-Length:")).toBe(true);
    const jsonPart = rawFramed.slice(rawFramed.indexOf("\r\n\r\n") + 4);
    const framedResp = JSON.parse(jsonPart) as { id: number; result: { tools: unknown[] } };
    expect(framedResp.id).toBe(2);
    expect(framedResp.result.tools.length).toBe(7);
    stop();
  });
});
