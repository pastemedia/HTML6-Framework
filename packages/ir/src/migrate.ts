import type { SceneIR } from "./types.js";
import { computeIRHash } from "./hash.js";

export const CURRENT_IR_VERSION = "0.1.0" as const;

export interface MigrationResult {
  ir: SceneIR;
  migratedFrom: string;
  migratedTo: string;
  notes: string[];
}

/**
 * Explicit IR schema migration pipeline.
 * Supports upgrading pre-0.1 prototype payloads (0.0.x) to 0.1.0 and acts as
 * the stable extension point for future minor/major IR releases.
 */
export function migrateIR(raw: unknown): MigrationResult {
  if (!raw || typeof raw !== "object") {
    throw new Error("Cannot migrate IR: expected a JSON object.");
  }
  const obj = raw as Record<string, unknown>;
  const version = typeof obj.irVersion === "string" ? obj.irVersion : "0.0.1";
  const notes: string[] = [];

  if (version === CURRENT_IR_VERSION) {
    const ir = obj as unknown as SceneIR;
    return {
      ir,
      migratedFrom: version,
      migratedTo: CURRENT_IR_VERSION,
      notes
    };
  }

  if (version.startsWith("0.0.")) {
    const film = (obj.film as Record<string, unknown>) ?? {};
    const fpsRaw = film.fps;
    const fps =
      typeof fpsRaw === "number"
        ? { num: Math.round(fpsRaw), den: 1 }
        : (fpsRaw as { num: number; den: number }) ?? { num: 24, den: 1 };
    notes.push("Upgraded legacy numeric fps to rational { num, den }.");

    const migrated: SceneIR = {
      irVersion: CURRENT_IR_VERSION,
      film: {
        id: String(film.id ?? "film"),
        fps,
        width: Number(film.width ?? 1920),
        height: Number(film.height ?? 1080),
        seed: Number(film.seed ?? 42),
        theme: String(film.theme ?? "semiflat"),
        quality: (film.quality as SceneIR["film"]["quality"]) ?? "auto",
        totalFrames: Number(film.totalFrames ?? 0)
      },
      scenes: Array.isArray(obj.scenes) ? (obj.scenes as SceneIR["scenes"]) : [],
      transitions: Array.isArray(obj.transitions) ? (obj.transitions as SceneIR["transitions"]) : [],
      assets: Array.isArray(obj.assets) ? (obj.assets as SceneIR["assets"]) : [],
      metadata: {
        compilerVersion: "0.1.0-migrated"
      }
    };
    migrated.metadata.irHash = computeIRHash(migrated);
    return {
      ir: migrated,
      migratedFrom: version,
      migratedTo: CURRENT_IR_VERSION,
      notes
    };
  }

  throw new Error(`Unsupported IR version "${version}". Supported versions: 0.0.x, ${CURRENT_IR_VERSION}.`);
}
