import type { Diagnostic, SceneIR } from "@omega/html6-ir";
import { generateAICatalogue, type AIComponentCatalogue } from "@omega/html6-components";
import { compileHtml6 } from "@omega/html6-compiler";
import { validateShotContinuity } from "@omega/html6-camera";
import { evaluateFrame, type EvaluatedFrameState } from "@omega/html6-timeline";
import type { AssetResolver } from "@omega/html6-assets";
import { patchSceneHtml, type ScenePatchOp, type PatchSceneResult } from "./patch.js";

export interface AIToolDescriptor {
  name:
    | "listComponents"
    | "searchAssets"
    | "validateScene"
    | "inspectFrame"
    | "patchScene"
    | "renderPreview"
    | "exportFilm";
  description: string;
  requiresApproval: boolean;
  inputSchema: Record<string, unknown>;
}

export const AI_TOOL_SCHEMAS: readonly AIToolDescriptor[] = [
  {
    name: "listComponents",
    description: "Returns the compact HTML6 custom-element component catalogue and required/optional attributes.",
    requiresApproval: false,
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "searchAssets",
    description: "Searches local asset lockfile metadata (never returns raw binary blobs).",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        kind: { enum: ["model", "actor", "audio", "matte", "texture", "visemes", "manifest"] }
      }
    }
  },
  {
    name: "validateScene",
    description: "Compiles HTML6 markup and runs schema, reference, CSS cascade, and cinematography continuity checks.",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      required: ["html"],
      properties: { html: { type: "string" }, css: { type: "string" } }
    }
  },
  {
    name: "inspectFrame",
    description: "Deterministically evaluates the exact scene, camera, actor actions, and subtitles at integer frame index n.",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      required: ["html", "frame"],
      properties: { html: { type: "string" }, frame: { type: "integer", minimum: 0 } }
    }
  },
  {
    name: "patchScene",
    description: "Applies minimal structured edits to an HTML6 document while preserving unknown attributes and formatting.",
    requiresApproval: false,
    inputSchema: {
      type: "object",
      required: ["html", "ops"],
      properties: { html: { type: "string" }, ops: { type: "array" } }
    }
  },
  {
    name: "renderPreview",
    description: "Renders a single preview frame (requires explicit approval when running full headless renders).",
    requiresApproval: true,
    inputSchema: {
      type: "object",
      required: ["html", "frame"],
      properties: { html: { type: "string" }, frame: { type: "integer", minimum: 0 } }
    }
  },
  {
    name: "exportFilm",
    description: "Exports rendered frames or video; requires explicit user approval before running.",
    requiresApproval: true,
    inputSchema: {
      type: "object",
      required: ["html", "format", "output"],
      properties: {
        html: { type: "string" },
        format: { enum: ["mp4", "webm", "png", "aiv"] },
        output: { type: "string" }
      }
    }
  }
];

export interface AIToolboxOptions {
  assetResolver?: AssetResolver;
  onRenderPreview?: (html: string, frame: number) => Promise<{ pngDataUrl?: string; width: number; height: number }>;
  onExportFilm?: (html: string, format: string, output: string) => Promise<{ output: string }>;
}

export class Html6AIToolbox {
  constructor(private readonly options: AIToolboxOptions = {}) {}

  listTools(): readonly AIToolDescriptor[] {
    return AI_TOOL_SCHEMAS;
  }

  listComponents(): AIComponentCatalogue {
    return generateAICatalogue();
  }

  searchAssets(query = "", kind?: "model" | "actor" | "audio" | "matte" | "texture" | "visemes" | "manifest") {
    if (!this.options.assetResolver) return [];
    // Return metadata only — never raw binaries (Spec §11)
    return this.options.assetResolver.search(query, kind).map((entry) => ({
      uri: `asset:${entry.id}@${entry.version}`,
      kind: entry.kind,
      size: entry.size,
      license: entry.license,
      compatibleThemes: entry.compatibleThemes ?? [],
      bounds: entry.bounds
    }));
  }

  validateScene(html: string, css?: string): {
    ok: boolean;
    ir?: SceneIR;
    diagnostics: Diagnostic[];
    continuityWarnings: Diagnostic[];
  } {
    const compiled = compileHtml6(html, { ...(css ? { css } : {}), strict: true, offline: true });
    const continuityWarnings = compiled.ir ? validateShotContinuity(compiled.ir) : [];
    return {
      ok: compiled.ok,
      ...(compiled.ir ? { ir: compiled.ir } : {}),
      diagnostics: compiled.diagnostics,
      continuityWarnings
    };
  }

  inspectFrame(html: string, frame: number): { ok: boolean; state?: EvaluatedFrameState; diagnostics: Diagnostic[] } {
    const compiled = compileHtml6(html, { strict: true, offline: true });
    if (!compiled.ok || !compiled.ir) {
      return { ok: false, diagnostics: compiled.diagnostics };
    }
    return {
      ok: true,
      state: evaluateFrame(compiled.ir, frame),
      diagnostics: compiled.diagnostics
    };
  }

  patchScene(html: string, ops: readonly ScenePatchOp[]): PatchSceneResult {
    return patchSceneHtml(html, ops);
  }

  async renderPreview(html: string, frame: number, approved = false) {
    if (!approved) {
      throw new Error("Approval required before invoking renderPreview.");
    }
    if (!this.options.onRenderPreview) {
      throw new Error("No preview renderer configured on Html6AIToolbox.");
    }
    return this.options.onRenderPreview(html, frame);
  }

  async exportFilm(html: string, format: "mp4" | "webm" | "png" | "aiv", output: string, approved = false) {
    if (!approved) {
      throw new Error("Approval required before invoking expensive exportFilm operation.");
    }
    if (!this.options.onExportFilm) {
      throw new Error("No film exporter configured on Html6AIToolbox.");
    }
    return this.options.onExportFilm(html, format, output);
  }
}
