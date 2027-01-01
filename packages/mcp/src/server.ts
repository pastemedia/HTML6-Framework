import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BackdropPreset, MaterialPreset, TransitionType } from "@omega/html6-ir";
import { generateAICatalogue } from "@omega/html6-components";
import { BUILTIN_UTILITIES } from "@omega/html6-utilities";
import { compileHtml6 } from "@omega/html6-compiler";
import { computeFrameStateHash, evaluateFrame } from "@omega/html6-timeline";
import { validateShotContinuity } from "@omega/html6-camera";
import { patchSceneHtml, type ScenePatchOp } from "@omega/html6-ai-sdk";
import { exportFilmHeadless } from "@omega/html6-exporter";

export const MCP_PROTOCOL_VERSION = "2024-11-05";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcError {
  code: number;
  message: string;
  data?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: JsonRpcError;
}

export interface McpContentText {
  type: "text";
  text: string;
}

export interface McpContentImage {
  type: "image";
  data: string;
  mimeType: string;
}

export type McpToolContent = McpContentText | McpContentImage;

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpResourceDefinition {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export interface Html6McpServerOptions {
  projectRoot?: string;
  outputDir?: string;
  chromePath?: string;
  /** Optional custom frame renderer hook (useful for unit testing or custom environments). */
  renderFrameImpl?: (opts: {
    html?: string;
    filmPath?: string;
    frame: number;
    width?: number;
    height?: number;
    transparent?: boolean;
    variables?: Record<string, string>;
    outputPath?: string;
  }) => Promise<{
    outputPath: string;
    width: number;
    height: number;
    elapsedMs: number;
    pngBytes?: Uint8Array;
  }>;
}

export const MCP_BACKDROP_PRESETS: ReadonlyArray<{ preset: BackdropPreset; description: string }> = [
  { preset: "portal", description: "Swirling multidimensional plasma vortex ring with glowing core and energy arcs." },
  { preset: "constellation", description: "Procedural Voronoi starfield with twinkling nodes, connecting constellation lines, and nebula haze." },
  { preset: "warp-field", description: "High-speed hyperspace radial starlight streaks with concentric energy tunnel rings." },
  { preset: "aurora", description: "Flowing northern-lights ribbons with shimmering vertical curtains over a starry night sky." },
  { preset: "liquid", description: "Domain-warped iridescent liquid metal plasma waves with smooth specular ridges." },
  { preset: "crt", description: "Retro phosphor CRT display with barrel curvature, scanlines, grid matrix, and oscilloscope wave." },
  { preset: "sunset-waves", description: "Synthwave striped glowing sun disc above an animated perspective neon horizon grid." }
];

export const MCP_MATERIAL_PRESETS: ReadonlyArray<{ className: string; preset: MaterialPreset; description: string }> = [
  { className: "mat-glass", preset: "glass", description: "Refractive physical studio glass with Fresnel rim, clearcoat, and procedural studio reflections." },
  { className: "mat-holographic", preset: "holographic", description: "Iridescent rainbow-shifting holographic shader with animated micro-glitter sparkles." },
  { className: "mat-chrome", preset: "chrome", description: "Mirror studio chrome with procedural softbox HDRI reflections." },
  { className: "mat-halftone", preset: "halftone", description: "Graphic comic/print halftone dot shading reactive to key lighting." },
  { className: "mat-wireframe-glow", preset: "wireframe-glow", description: "Luminous cybernetic Fresnel rim with animated triplanar wireframe grid." }
];

export const MCP_TRANSITION_TYPES: ReadonlyArray<{ type: TransitionType; gpuShader: boolean; description: string }> = [
  { type: "cut", gpuShader: false, description: "Instant hard editorial cut." },
  { type: "fade", gpuShader: false, description: "Smooth fade through black." },
  { type: "dip-to-black", gpuShader: false, description: "Dip to black between scenes." },
  { type: "crossfade", gpuShader: true, description: "True dual-scene WebGL2 GPU cross-dissolve." },
  { type: "wipe-left", gpuShader: true, description: "Directional horizontal wipe from right to left with luminous edge sheen." },
  { type: "wipe-right", gpuShader: true, description: "Directional horizontal wipe from left to right with luminous edge sheen." },
  { type: "radial-wipe", gpuShader: true, description: "Aspect-corrected circular iris wipe from frame center." },
  { type: "zoom-blur", gpuShader: true, description: "Cinematic 8-tap radial whip-zoom motion blur transition." },
  { type: "glitch", gpuShader: true, description: "Deterministic scan-band glitch with RGB chromatic aberration." },
  { type: "displacement", gpuShader: true, description: "Procedural liquid/ripple noise warp dissolve." }
];

export const HTML6_MCP_TOOLS: readonly McpToolDefinition[] = [
  {
    name: "list_components",
    description:
      "Lists all Omega HTML6 custom elements, attributes, procedural GLSL backdrop presets (<h6-backdrop>), procedural studio materials (.mat-*), and WebGL2 GPU transitions.",
    inputSchema: {
      type: "object",
      properties: {
        category: {
          type: "string",
          description: "Optional filter by component category (root, structure, stage, cinematography, timeline, audio, post, overlay)."
        }
      }
    }
  },
  {
    name: "list_utilities",
    description: "Searches built-in HTML6 CSS utility classes (materials, lenses, framing, camera motion, lighting, weather, post, color grading).",
    inputSchema: {
      type: "object",
      properties: {
        family: { type: "string", description: "Optional utility family filter (e.g. material, lens, lighting, post, grading)." },
        query: { type: "string", description: "Optional substring search against class name or description." }
      }
    }
  },
  {
    name: "validate_film",
    description: "Compiles an HTML6 film document in strict offline mode and runs schema, CSS cascade, asset URI, and cinematography continuity checks.",
    inputSchema: {
      type: "object",
      required: ["html"],
      properties: {
        html: { type: "string", description: "Complete HTML6 markup containing <h6-film>." },
        css: { type: "string", description: "Optional additional CSS rules." },
        variables: { type: "object", additionalProperties: { type: "string" }, description: "Optional template variable overrides." },
        shorthand: { type: "boolean", description: "Enable shorthand tag desugaring." }
      }
    }
  },
  {
    name: "compile_film",
    description: "Compiles an HTML6 film document into canonical SceneIR JSON, used utility classes, compiled CSS, and diagnostics.",
    inputSchema: {
      type: "object",
      required: ["html"],
      properties: {
        html: { type: "string", description: "Complete HTML6 markup containing <h6-film>." },
        css: { type: "string", description: "Optional additional CSS rules." },
        variables: { type: "object", additionalProperties: { type: "string" }, description: "Optional template variable overrides." },
        transparent: { type: "boolean", description: "Override film transparent alpha channel export mode." },
        shorthand: { type: "boolean", description: "Enable shorthand tag desugaring." }
      }
    }
  },
  {
    name: "inspect_frame",
    description: "Deterministically evaluates the exact scene, backdrop, camera, object transforms, studio materials, effects, graphics, and frame state hash at integer frame index n.",
    inputSchema: {
      type: "object",
      required: ["html", "frame"],
      properties: {
        html: { type: "string", description: "HTML6 film markup." },
        frame: { type: "integer", minimum: 0, description: "0-indexed integer frame number." },
        variables: { type: "object", additionalProperties: { type: "string" } }
      }
    }
  },
  {
    name: "patch_scene",
    description: "Applies minimal structured edits to an HTML6 document while preserving formatting, comments, and untouched attributes.",
    inputSchema: {
      type: "object",
      required: ["html", "ops"],
      properties: {
        html: { type: "string", description: "Source HTML6 document." },
        ops: {
          type: "array",
          description:
            "Array of ScenePatchOp objects: setAttribute({elementId,name,value}), removeAttribute({elementId,name}), addClass({elementId,className}), removeClass({elementId,className}), setText({elementId,text}), appendChildHtml({parentId,html}).",
          items: { type: "object" }
        }
      }
    }
  },
  {
    name: "render_frame",
    description: "Renders a single deterministic PNG frame from inline HTML6 markup or a local film file using the headless WebGL2 renderer.",
    inputSchema: {
      type: "object",
      required: ["frame"],
      properties: {
        html: { type: "string", description: "Inline HTML6 film markup (provide either html or filmPath)." },
        filmPath: { type: "string", description: "Relative path to a local HTML6 film file within the project root." },
        frame: { type: "integer", minimum: 0, description: "0-indexed frame number to render." },
        width: { type: "integer", minimum: 16, maximum: 4096, description: "Optional width override." },
        height: { type: "integer", minimum: 16, maximum: 4096, description: "Optional height override." },
        transparent: { type: "boolean", description: "Render with transparent alpha channel." },
        variables: { type: "object", additionalProperties: { type: "string" }, description: "Template variable overrides." },
        includeImageBase64: { type: "boolean", description: "Include base64 PNG image content block in tool response (default true)." }
      }
    }
  }
];

export const HTML6_MCP_RESOURCES: readonly McpResourceDefinition[] = [
  {
    uri: "html6://catalog/components",
    name: "HTML6 Component Catalogue",
    description: "Complete declarative HTML6 custom-element specification.",
    mimeType: "application/json"
  },
  {
    uri: "html6://catalog/backdrops",
    name: "HTML6 Procedural GLSL Backdrops",
    description: "Zero-asset WebGL2 shader backdrop presets for <h6-backdrop>.",
    mimeType: "application/json"
  },
  {
    uri: "html6://catalog/materials",
    name: "HTML6 Procedural Studio Materials",
    description: "Physical and GLSL studio material utility presets (.mat-*).",
    mimeType: "application/json"
  },
  {
    uri: "html6://catalog/transitions",
    name: "HTML6 GPU Shader Transitions",
    description: "Built-in scene transition types including dual-scene WebGL2 shader transitions.",
    mimeType: "application/json"
  },
  {
    uri: "html6://catalog/utilities",
    name: "HTML6 CSS Utility Classes",
    description: "All built-in CSS utility classes and their --h6-* custom properties.",
    mimeType: "application/json"
  }
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asStringMap(value: unknown): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value)) {
    if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
      out[k] = String(v);
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function resolveContainedPath(rootDir: string, relPath: string): string {
  const absRoot = path.resolve(rootDir);
  if (path.isAbsolute(relPath) || relPath.includes("..") || relPath.includes("\\")) {
    throw new Error(`Unsafe filmPath "${relPath}". Only relative paths inside projectRoot are allowed.`);
  }
  const resolved = path.resolve(absRoot, relPath);
  if (!resolved.startsWith(absRoot + path.sep) && resolved !== absRoot) {
    throw new Error(`Path traversal blocked for "${relPath}".`);
  }
  return resolved;
}

export class Html6McpServer {
  private readonly projectRoot: string;
  private readonly outputDir: string;
  private readonly chromePath?: string;
  private readonly renderFrameImpl?: Html6McpServerOptions["renderFrameImpl"];

  constructor(options: Html6McpServerOptions = {}) {
    this.projectRoot = path.resolve(options.projectRoot ?? process.cwd());
    this.outputDir = path.resolve(options.outputDir ?? path.join(os.tmpdir(), "html6-mcp-renders"));
    if (options.chromePath) this.chromePath = options.chromePath;
    if (options.renderFrameImpl) this.renderFrameImpl = options.renderFrameImpl;
  }

  async handleMessage(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const isNotification = req.id === undefined;
    const id = req.id ?? null;

    if (req.method === "notifications/initialized" || req.method === "notifications/cancelled") {
      return null;
    }

    try {
      let result: unknown;
      switch (req.method) {
        case "initialize": {
          result = {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {
              tools: {},
              resources: {}
            },
            serverInfo: {
              name: "@omega/html6-mcp",
              version: "0.1.0"
            },
            instructions:
              "Omega HTML6 Framework MCP Server (independent declarative 3D film, VFX, and motion-graphics framework; not a browser standard). Use list_components and list_utilities to discover tags/presets, validate_film or compile_film to check markup, inspect_frame for deterministic state, patch_scene for surgical edits, and render_frame for PNG preview frames."
          };
          break;
        }
        case "ping": {
          result = {};
          break;
        }
        case "tools/list": {
          result = { tools: HTML6_MCP_TOOLS };
          break;
        }
        case "tools/call": {
          const params = req.params ?? {};
          const name = typeof params.name === "string" ? params.name : "";
          const args = isRecord(params.arguments) ? params.arguments : {};
          result = await this.callTool(name, args);
          break;
        }
        case "resources/list": {
          result = { resources: HTML6_MCP_RESOURCES };
          break;
        }
        case "resources/read": {
          const uri = typeof req.params?.uri === "string" ? req.params.uri : "";
          result = this.readResource(uri);
          break;
        }
        default: {
          if (isNotification) return null;
          return {
            jsonrpc: "2.0",
            id,
            error: {
              code: -32601,
              message: `Method not found: ${req.method}`
            }
          };
        }
      }

      if (isNotification) return null;
      return { jsonrpc: "2.0", id, result };
    } catch (err) {
      if (isNotification) return null;
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32603,
          message: err instanceof Error ? err.message : String(err)
        }
      };
    }
  }

  private readResource(uri: string): { contents: Array<{ uri: string; mimeType: string; text: string }> } {
    let payload: unknown;
    switch (uri) {
      case "html6://catalog/components":
        payload = generateAICatalogue();
        break;
      case "html6://catalog/backdrops":
        payload = { presets: MCP_BACKDROP_PRESETS };
        break;
      case "html6://catalog/materials":
        payload = { presets: MCP_MATERIAL_PRESETS };
        break;
      case "html6://catalog/transitions":
        payload = { transitions: MCP_TRANSITION_TYPES };
        break;
      case "html6://catalog/utilities":
        payload = { utilities: BUILTIN_UTILITIES };
        break;
      default:
        throw new Error(`Unknown HTML6 MCP resource URI: ${uri}`);
    }
    return {
      contents: [
        {
          uri,
          mimeType: "application/json",
          text: JSON.stringify(payload, null, 2)
        }
      ]
    };
  }

  private async callTool(
    name: string,
    args: Record<string, unknown>
  ): Promise<{ content: McpToolContent[]; isError?: boolean }> {
    const okJson = (data: unknown): { content: McpToolContent[] } => ({
      content: [{ type: "text", text: JSON.stringify(data, null, 2) }]
    });
    const errText = (message: string): { content: McpToolContent[]; isError: boolean } => ({
      content: [{ type: "text", text: message }],
      isError: true
    });

    switch (name) {
      case "list_components": {
        const catalogue = generateAICatalogue();
        const category = typeof args.category === "string" ? args.category.trim().toLowerCase() : "";
        const components = category
          ? catalogue.components.filter((c) => c.category.toLowerCase() === category)
          : catalogue.components;
        return okJson({
          registryVersion: catalogue.registryVersion,
          components,
          backdrops: MCP_BACKDROP_PRESETS,
          materials: MCP_MATERIAL_PRESETS,
          transitions: MCP_TRANSITION_TYPES
        });
      }

      case "list_utilities": {
        const family = typeof args.family === "string" ? args.family.trim().toLowerCase() : "";
        const query = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
        const matches = BUILTIN_UTILITIES.filter((u) => {
          if (family && u.family.toLowerCase() !== family) return false;
          if (query) {
            return (
              u.className.toLowerCase().includes(query) ||
              u.description.toLowerCase().includes(query) ||
              Object.keys(u.declarations).some((k) => k.toLowerCase().includes(query))
            );
          }
          return true;
        }).map((u) => ({
          className: u.className,
          prefixedClassName: `h6-${u.className}`,
          family: u.family,
          declarations: u.declarations,
          description: u.description
        }));
        return okJson({ count: matches.length, utilities: matches });
      }

      case "validate_film": {
        const html = typeof args.html === "string" ? args.html : "";
        if (!html) return errText("validate_film requires a non-empty 'html' string.");
        const css = typeof args.css === "string" ? args.css : undefined;
        const variables = asStringMap(args.variables);
        const shorthand = typeof args.shorthand === "boolean" ? args.shorthand : false;
        const compiled = compileHtml6(html, {
          ...(css ? { css } : {}),
          ...(variables ? { variables } : {}),
          shorthand,
          strict: true,
          offline: true
        });
        const continuityWarnings = compiled.ir ? validateShotContinuity(compiled.ir) : [];
        return okJson({
          ok: compiled.ok,
          ...(compiled.ir
            ? {
                filmId: compiled.ir.film.id,
                irHash: compiled.ir.metadata.irHash,
                fps: compiled.ir.film.fps,
                resolution: { width: compiled.ir.film.width, height: compiled.ir.film.height },
                totalFrames: compiled.ir.film.totalFrames,
                scenes: compiled.ir.scenes.map((s) => ({
                  id: s.id,
                  durationFrames: s.durationFrames,
                  backdrop: s.backdrop?.preset ?? null,
                  effects: s.effects.length,
                  graphics: s.graphics?.length ?? 0,
                  videos: s.videos?.length ?? 0
                }))
              }
            : {}),
          diagnostics: compiled.diagnostics,
          continuityWarnings
        });
      }

      case "compile_film": {
        const html = typeof args.html === "string" ? args.html : "";
        if (!html) return errText("compile_film requires a non-empty 'html' string.");
        const css = typeof args.css === "string" ? args.css : undefined;
        const variables = asStringMap(args.variables);
        const transparent = typeof args.transparent === "boolean" ? args.transparent : undefined;
        const shorthand = typeof args.shorthand === "boolean" ? args.shorthand : false;
        const compiled = compileHtml6(html, {
          ...(css ? { css } : {}),
          ...(variables ? { variables } : {}),
          ...(transparent !== undefined ? { transparent } : {}),
          shorthand,
          strict: true,
          offline: true
        });
        return okJson({
          ok: compiled.ok,
          ir: compiled.ir,
          usedClasses: compiled.usedClasses,
          compiledCss: compiled.compiledCss,
          diagnostics: compiled.diagnostics
        });
      }

      case "inspect_frame": {
        const html = typeof args.html === "string" ? args.html : "";
        const frame = typeof args.frame === "number" ? Math.trunc(args.frame) : -1;
        if (!html) return errText("inspect_frame requires a non-empty 'html' string.");
        if (!Number.isInteger(frame) || frame < 0) return errText("inspect_frame requires a non-negative integer 'frame'.");
        const variables = asStringMap(args.variables);
        const compiled = compileHtml6(html, {
          ...(variables ? { variables } : {}),
          strict: true,
          offline: true
        });
        if (!compiled.ok || !compiled.ir) {
          return okJson({ ok: false, diagnostics: compiled.diagnostics });
        }
        const state = evaluateFrame(compiled.ir, frame);
        return okJson({
          ok: true,
          frameHash: computeFrameStateHash(state),
          state,
          diagnostics: compiled.diagnostics
        });
      }

      case "patch_scene": {
        const html = typeof args.html === "string" ? args.html : "";
        const ops = Array.isArray(args.ops) ? (args.ops as ScenePatchOp[]) : null;
        if (!html || !ops) return errText("patch_scene requires 'html' string and 'ops' array.");
        const res = patchSceneHtml(html, ops);
        return okJson(res);
      }

      case "render_frame": {
        const frame = typeof args.frame === "number" ? Math.trunc(args.frame) : -1;
        if (!Number.isInteger(frame) || frame < 0) {
          return errText("render_frame requires a non-negative integer 'frame'.");
        }
        const html = typeof args.html === "string" ? args.html : undefined;
        const filmPath = typeof args.filmPath === "string" ? args.filmPath : undefined;
        if (!html && !filmPath) {
          return errText("render_frame requires either 'html' or 'filmPath'.");
        }
        const width = typeof args.width === "number" ? Math.trunc(args.width) : undefined;
        const height = typeof args.height === "number" ? Math.trunc(args.height) : undefined;
        const transparent = typeof args.transparent === "boolean" ? args.transparent : undefined;
        const variables = asStringMap(args.variables);
        const includeImageBase64 = typeof args.includeImageBase64 === "boolean" ? args.includeImageBase64 : true;

        if (this.renderFrameImpl) {
          const rendered = await this.renderFrameImpl({
            ...(html ? { html } : {}),
            ...(filmPath ? { filmPath } : {}),
            frame,
            ...(width !== undefined ? { width } : {}),
            ...(height !== undefined ? { height } : {}),
            ...(transparent !== undefined ? { transparent } : {}),
            ...(variables ? { variables } : {})
          });
          const content: McpToolContent[] = [
            {
              type: "text",
              text: JSON.stringify(
                {
                  ok: true,
                  frame,
                  outputPath: rendered.outputPath,
                  width: rendered.width,
                  height: rendered.height,
                  elapsedMs: rendered.elapsedMs
                },
                null,
                2
              )
            }
          ];
          if (includeImageBase64 && rendered.pngBytes) {
            content.push({
              type: "image",
              data: Buffer.from(rendered.pngBytes).toString("base64"),
              mimeType: "image/png"
            });
          }
          return { content };
        }

        fs.mkdirSync(this.outputDir, { recursive: true });
        const runDir = fs.mkdtempSync(path.join(this.outputDir, "frame-"));
        let targetHtmlPath: string;
        let resolvedProjectRoot = this.projectRoot;

        if (filmPath) {
          targetHtmlPath = resolveContainedPath(this.projectRoot, filmPath);
          if (!fs.existsSync(targetHtmlPath)) {
            return errText(`Film file not found: ${filmPath}`);
          }
        } else {
          // Validate before launching headless browser
          const check = compileHtml6(html!, {
            ...(variables ? { variables } : {}),
            ...(transparent !== undefined ? { transparent } : {}),
            strict: true,
            offline: true
          });
          if (!check.ok) {
            return okJson({ ok: false, diagnostics: check.diagnostics });
          }
          targetHtmlPath = path.join(runDir, "film.html");
          fs.writeFileSync(targetHtmlPath, html!, "utf8");
          resolvedProjectRoot = this.projectRoot;
        }

        const outPngDir = path.join(runDir, "frames");
        const exported = await exportFilmHeadless({
          filmHtmlPath: targetHtmlPath,
          projectRoot: resolvedProjectRoot,
          format: "png",
          outputPath: outPngDir,
          framesDir: outPngDir,
          startFrame: frame,
          endFrame: frame + 1,
          includeAudio: false,
          ...(width !== undefined ? { widthOverride: width } : {}),
          ...(height !== undefined ? { heightOverride: height } : {}),
          ...(transparent !== undefined ? { transparent } : {}),
          ...(variables ? { variables } : {}),
          ...(this.chromePath ? { chromePath: this.chromePath } : {})
        });

        const frameFile = path.join(outPngDir, `frame_${String(frame).padStart(6, "0")}.png`);
        const content: McpToolContent[] = [
          {
            type: "text",
            text: JSON.stringify(
              {
                ok: true,
                frame,
                outputPath: frameFile,
                width: width ?? exported.ir.film.width,
                height: height ?? exported.ir.film.height,
                transparent: exported.transparent,
                elapsedMs: exported.elapsedMs
              },
              null,
              2
            )
          }
        ];

        if (includeImageBase64 && fs.existsSync(frameFile)) {
          const pngBytes = fs.readFileSync(frameFile);
          content.push({
            type: "image",
            data: pngBytes.toString("base64"),
            mimeType: "image/png"
          });
        }

        return { content };
      }

      default:
        return errText(`Unknown HTML6 MCP tool: ${name}`);
    }
  }
}
