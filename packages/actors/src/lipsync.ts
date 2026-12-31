import type { Diagnostic } from "@omega/html6-ir";

export type RhubarbMouthShape = "A" | "B" | "C" | "D" | "E" | "F" | "G" | "H" | "X";

export interface VisemeCue {
  start: number; // seconds
  end: number; // seconds
  value: RhubarbMouthShape;
}

export interface VisemeTrack {
  lang: string;
  source: "manual" | "rhubarb-json" | "rhubarb-tsv";
  cues: VisemeCue[];
}

/**
 * Languages supported by standard English/phonetic Rhubarb auto-alignment.
 * Languages such as Manipuri ("mni" / Meitei Mayek), Bengali ("bn"), and Hindi ("hi")
 * require explicit manual/language-specific viseme timing rather than silently assuming
 * English phoneme models (Spec §8).
 */
export const AUTO_PHONEME_SUPPORTED_LANGS = new Set(["en", "en-us", "en-gb"]);

export function validateLipSyncLanguage(
  lang: string,
  hasExplicitVisemeFile: boolean
): { ok: boolean; diagnostics: Diagnostic[] } {
  const normalized = lang.trim().toLowerCase();
  if (hasExplicitVisemeFile) {
    return { ok: true, diagnostics: [] };
  }
  if (!AUTO_PHONEME_SUPPORTED_LANGS.has(normalized)) {
    return {
      ok: false,
      diagnostics: [
        {
          code: "H6_LIPSYNC_LANG_UNSUPPORTED",
          severity: "warning",
          message: `Automatic English phoneme alignment is not valid for language "${lang}". Provide an explicit visemes timing file (JSON/TSV) or use manual timing import; falling back to neutral syllable cadence.`
        }
      ]
    };
  }
  return { ok: true, diagnostics: [] };
}

/**
 * Maps Rhubarb mouth shapes (A..H, X) to standard facial morph target weights.
 */
export const VISEME_TO_MORPHS: Record<RhubarbMouthShape, Record<string, number>> = {
  X: { jawOpen: 0, mouthWide: 0, mouthRound: 0 },
  A: { jawOpen: 0.05, mouthWide: 0.1, mouthRound: 0 },
  B: { jawOpen: 0.25, mouthWide: 0.35, mouthRound: 0 },
  C: { jawOpen: 0.55, mouthWide: 0.45, mouthRound: 0.1 },
  D: { jawOpen: 0.85, mouthWide: 0.3, mouthRound: 0.15 },
  E: { jawOpen: 0.5, mouthWide: 0.1, mouthRound: 0.65 },
  F: { jawOpen: 0.25, mouthWide: 0, mouthRound: 0.85 },
  G: { jawOpen: 0.3, mouthWide: 0.25, mouthRound: 0.2 },
  H: { jawOpen: 0.45, mouthWide: 0.2, mouthRound: 0.2 }
};

export function parseVisemeTrack(raw: string, lang = "en"): VisemeTrack {
  const trimmed = raw.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed) as { mouthCues?: VisemeCue[]; cues?: VisemeCue[]; lang?: string } | VisemeCue[];
    const cues = Array.isArray(parsed) ? parsed : (parsed.mouthCues ?? parsed.cues ?? []);
    return {
      lang: (!Array.isArray(parsed) && parsed.lang) || lang,
      source: "rhubarb-json",
      cues: cues.map((c) => ({
        start: Number(c.start),
        end: Number(c.end),
        value: (String(c.value).toUpperCase() as RhubarbMouthShape) || "X"
      }))
    };
  }

  // Rhubarb TSV format: "<timestamp>\t<mouthShape>"
  const lines = trimmed.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const points: Array<{ time: number; value: RhubarbMouthShape }> = [];
  for (const line of lines) {
    const [tStr, shape] = line.split(/\t|\s+/);
    if (tStr && shape) {
      points.push({ time: Number(tStr), value: shape.trim().toUpperCase() as RhubarbMouthShape });
    }
  }
  const cues: VisemeCue[] = [];
  for (let i = 0; i < points.length; i++) {
    const cur = points[i]!;
    const next = points[i + 1];
    cues.push({
      start: cur.time,
      end: next ? next.time : cur.time + 0.15,
      value: cur.value
    });
  }
  return { lang, source: "rhubarb-tsv", cues };
}

export function evaluateVisemeMorphs(track: VisemeTrack, localSeconds: number): Record<string, number> {
  for (const cue of track.cues) {
    if (localSeconds >= cue.start && localSeconds < cue.end) {
      return { ...(VISEME_TO_MORPHS[cue.value] ?? VISEME_TO_MORPHS.X) };
    }
  }
  return { ...VISEME_TO_MORPHS.X };
}
