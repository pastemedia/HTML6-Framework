import { Ajv2020 } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import type { Diagnostic, SceneIR, ActorManifest, AssetLockfile, AivManifest } from "./types.js";

const ajv = new Ajv2020({ allErrors: true, strict: false });
(addFormats as unknown as (instance: Ajv2020) => void)(ajv);

const sceneIRSchema = {
  type: "object",
  additionalProperties: false,
  required: ["irVersion", "film", "scenes", "transitions", "assets", "metadata"],
  properties: {
    irVersion: { const: "0.1.0" },
    film: {
      type: "object",
      required: ["id", "fps", "width", "height", "seed", "theme", "quality", "totalFrames"],
      properties: {
        id: { type: "string", minLength: 1 },
        fps: {
          type: "object",
          required: ["num", "den"],
          properties: {
            num: { type: "integer", minimum: 1 },
            den: { type: "integer", minimum: 1 }
          }
        },
        width: { type: "integer", minimum: 16, maximum: 16384 },
        height: { type: "integer", minimum: 16, maximum: 16384 },
        seed: { type: "integer" },
        theme: { type: "string", minLength: 1 },
        quality: { enum: ["low", "medium", "high", "auto"] },
        totalFrames: { type: "integer", minimum: 0 },
        transparent: { type: "boolean" },
        scroll: { type: "boolean" },
        bpm: { type: "number", exclusiveMinimum: 0 },
        variables: { type: "object", additionalProperties: { type: "string" } },
        styles: { type: "object" },
        location: { type: "object" }
      }
    },
    scenes: {
      type: "array",
      minItems: 1,
      items: {
        type: "object",
        required: [
          "id",
          "startFrame",
          "endFrame",
          "durationFrames",
          "layers",
          "cameras",
          "lights",
          "timeline",
          "effects",
          "subtitles",
          "styles"
        ],
        properties: {
          id: { type: "string", minLength: 1 },
          startFrame: { type: "integer", minimum: 0 },
          endFrame: { type: "integer", minimum: 1 },
          durationFrames: { type: "integer", minimum: 1 },
          layers: { type: "array" },
          cameras: { type: "array" },
          lights: { type: "array" },
          timeline: { type: "object" },
          effects: { type: "array" },
          graphics: { type: "array" },
          videos: { type: "array" },
          backdrop: { type: "object" },
          subtitles: { type: "array" },
          weather: { enum: ["clear", "rain", "snow", "dust"] },
          colorGrade: { enum: ["none", "warm", "cool", "sepia", "noir", "vibrant"] },
          posterizeFps: { type: "number", exclusiveMinimum: 0 },
          bpm: { type: "number", exclusiveMinimum: 0 },
          styles: { type: "object" },
          location: { type: "object" }
        }
      }
    },
    transitions: { type: "array" },
    assets: { type: "array" },
    metadata: {
      type: "object",
      required: ["compilerVersion"],
      properties: {
        compilerVersion: { type: "string" },
        irHash: { type: "string" }
      }
    }
  }
};

const actorManifestSchema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "version", "rig", "skeleton", "clips", "morphTargets", "scale", "bounds", "license"],
  properties: {
    id: { type: "string", minLength: 1 },
    version: { type: "string", minLength: 1 },
    rig: { type: "string", minLength: 1 },
    skeleton: {
      type: "object",
      required: ["profile", "bones"],
      properties: {
        profile: { enum: ["humanoid-v1", "custom"] },
        bones: { type: "object", additionalProperties: { type: "string" } }
      }
    },
    clips: {
      type: "array",
      items: {
        type: "object",
        required: ["name", "duration"],
        properties: {
          name: { type: "string", minLength: 1 },
          duration: { type: "number", exclusiveMinimum: 0 },
          loop: { type: "boolean" }
        }
      }
    },
    morphTargets: { type: "array", items: { type: "string" } },
    voice: {
      type: "object",
      properties: {
        id: { type: "string" },
        supportedLanguages: { type: "array", items: { type: "string" } }
      }
    },
    costumes: { type: "array", items: { type: "string" } },
    scale: { type: "number", exclusiveMinimum: 0 },
    bounds: {
      type: "object",
      required: ["min", "max"],
      properties: {
        min: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 },
        max: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3 }
      }
    },
    license: { type: "string", minLength: 1 }
  }
};

const assetLockfileSchema = {
  type: "object",
  additionalProperties: false,
  required: ["schemaVersion", "assets"],
  properties: {
    schemaVersion: { const: "0.1.0" },
    assets: {
      type: "object",
      additionalProperties: {
        type: "object",
        required: ["id", "version", "kind", "path", "sha256", "size", "license"],
        properties: {
          id: { type: "string", minLength: 1 },
          version: { type: "string", minLength: 1 },
          kind: { enum: ["model", "actor", "audio", "matte", "texture", "visemes", "manifest"] },
          path: { type: "string", minLength: 1 },
          sha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
          size: { type: "integer", minimum: 0 },
          license: { type: "string", minLength: 1 }
        }
      }
    }
  }
};

const aivManifestSchema = {
  type: "object",
  additionalProperties: false,
  required: [
    "aivVersion",
    "runtimeVersion",
    "filmId",
    "entryHtml",
    "irPath",
    "lockfilePath",
    "rendererRequirements",
    "trustedScript",
    "files"
  ],
  properties: {
    aivVersion: { const: "0.1.0-provisional" },
    runtimeVersion: { type: "string", minLength: 1 },
    filmId: { type: "string", minLength: 1 },
    title: { type: "string" },
    entryHtml: { const: "film.html" },
    entryCss: { type: "string" },
    entryJs: { type: "string" },
    irPath: { const: "scene.ir.json" },
    lockfilePath: { const: "assets.lock.json" },
    previewPath: { type: "string" },
    trustedScript: { type: "boolean" },
    rendererRequirements: {
      type: "object",
      required: ["minBackend"],
      properties: {
        minBackend: { enum: ["canvas2d", "webgl2", "webgpu"] },
        minVramMB: { type: "integer", minimum: 0 },
        themes: { type: "array", items: { type: "string" } }
      }
    },
    files: {
      type: "object",
      additionalProperties: {
        type: "object",
        required: ["sha256", "size"],
        properties: {
          sha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
          size: { type: "integer", minimum: 0 }
        }
      }
    }
  }
};

const checkSceneIR = ajv.compile(sceneIRSchema);
const checkActorManifest = ajv.compile(actorManifestSchema);
const checkAssetLockfile = ajv.compile(assetLockfileSchema);
const checkAivManifest = ajv.compile(aivManifestSchema);

function mapAjvErrors(code: string, errors: typeof checkSceneIR.errors): Diagnostic[] {
  if (!errors) return [];
  return errors.map((e) => ({
    code,
    severity: "error",
    path: e.instancePath || "/",
    message: `${e.instancePath || "/"} ${e.message ?? "schema violation"}`
  }));
}

export function validateSceneIR(ir: unknown): { valid: boolean; diagnostics: Diagnostic[]; value?: SceneIR } {
  const valid = checkSceneIR(ir);
  if (!valid) {
    return { valid: false, diagnostics: mapAjvErrors("H6_IR_SCHEMA", checkSceneIR.errors) };
  }
  const typed = ir as unknown as SceneIR;
  const diagnostics: Diagnostic[] = [];

  for (const scene of typed.scenes) {
    if (scene.endFrame <= scene.startFrame) {
      diagnostics.push({
        code: "H6_IR_INVALID_RANGE",
        severity: "error",
        path: `/scenes/${scene.id}`,
        message: `Scene "${scene.id}" has invalid half-open frame range [${scene.startFrame}, ${scene.endFrame}).`
      });
    }
    if (scene.endFrame - scene.startFrame !== scene.durationFrames) {
      diagnostics.push({
        code: "H6_IR_DURATION_MISMATCH",
        severity: "error",
        path: `/scenes/${scene.id}`,
        message: `Scene "${scene.id}" durationFrames (${scene.durationFrames}) does not match endFrame - startFrame (${scene.endFrame - scene.startFrame}).`
      });
    }
  }

  return {
    valid: diagnostics.length === 0,
    diagnostics,
    ...(diagnostics.length === 0 ? { value: typed } : {})
  };
}

export function validateActorManifest(data: unknown): { valid: boolean; diagnostics: Diagnostic[]; value?: ActorManifest } {
  const valid = checkActorManifest(data);
  if (!valid) {
    return { valid: false, diagnostics: mapAjvErrors("H6_ACTOR_SCHEMA", checkActorManifest.errors) };
  }
  return { valid: true, diagnostics: [], value: data as unknown as ActorManifest };
}

export function validateAssetLockfile(data: unknown): { valid: boolean; diagnostics: Diagnostic[]; value?: AssetLockfile } {
  const valid = checkAssetLockfile(data);
  if (!valid) {
    return { valid: false, diagnostics: mapAjvErrors("H6_LOCKFILE_SCHEMA", checkAssetLockfile.errors) };
  }
  return { valid: true, diagnostics: [], value: data as unknown as AssetLockfile };
}

export function validateAivManifest(data: unknown): { valid: boolean; diagnostics: Diagnostic[]; value?: AivManifest } {
  const valid = checkAivManifest(data);
  if (!valid) {
    return { valid: false, diagnostics: mapAjvErrors("H6_AIV_SCHEMA", checkAivManifest.errors) };
  }
  return { valid: true, diagnostics: [], value: data as unknown as AivManifest };
}
