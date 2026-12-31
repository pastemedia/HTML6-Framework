import { frameToSeconds, type SceneIR } from "@omega/html6-ir";

export interface SubtitleCue {
  index: number;
  startSeconds: number;
  endSeconds: number;
  actor: string;
  lang: string;
  text: string;
  fontStack: string;
  direction: "ltr" | "rtl";
}

/**
 * Selects appropriate Unicode-capable font stack for HarfBuzz/browser text shaping
 * covering Meitei Mayek (Manipuri), Bengali, Devanagari (Hindi), and Latin scripts.
 */
export function fontStackForLanguage(lang: string): string {
  const code = lang.trim().toLowerCase().split("-")[0] ?? "en";
  switch (code) {
    case "mni":
      return '"Noto Sans Meetei Mayek", "Noto Sans Bengali", "Noto Sans", sans-serif';
    case "bn":
      return '"Noto Sans Bengali", "Noto Sans", sans-serif';
    case "hi":
      return '"Noto Sans Devanagari", "Noto Sans", sans-serif';
    default:
      return '"Noto Sans", "Noto Sans Meetei Mayek", "Noto Sans Bengali", "Noto Sans Devanagari", system-ui, sans-serif';
  }
}

export function extractSubtitleCues(ir: SceneIR, langFilter?: string): SubtitleCue[] {
  const cues: SubtitleCue[] = [];
  let idx = 1;
  for (const scene of ir.scenes) {
    for (const dlg of scene.timeline.dialogues) {
      if (!dlg.text) continue;
      if (langFilter && dlg.lang.toLowerCase() !== langFilter.toLowerCase()) continue;
      cues.push({
        index: idx++,
        startSeconds: frameToSeconds(scene.startFrame + dlg.startFrame, ir.film.fps),
        endSeconds: frameToSeconds(scene.startFrame + dlg.endFrame, ir.film.fps),
        actor: dlg.actor,
        lang: dlg.lang,
        text: dlg.text,
        fontStack: fontStackForLanguage(dlg.lang),
        direction: "ltr"
      });
    }
  }
  return cues;
}

function formatTimestamp(sec: number, decimalSep: "," | "."): string {
  const totalMs = Math.max(0, Math.round(sec * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const s = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const m = totalMin % 60;
  const h = Math.floor(totalMin / 60);
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${decimalSep}${String(ms).padStart(3, "0")}`;
}

export function exportWebVTT(cues: readonly SubtitleCue[]): string {
  const lines = ["WEBVTT", ""];
  for (const cue of cues) {
    lines.push(`${formatTimestamp(cue.startSeconds, ".")} --> ${formatTimestamp(cue.endSeconds, ".")}`);
    lines.push(cue.text);
    lines.push("");
  }
  return lines.join("\n");
}

export function exportSRT(cues: readonly SubtitleCue[]): string {
  const lines: string[] = [];
  for (const cue of cues) {
    lines.push(String(cue.index));
    lines.push(`${formatTimestamp(cue.startSeconds, ",")} --> ${formatTimestamp(cue.endSeconds, ",")}`);
    lines.push(cue.text);
    lines.push("");
  }
  return lines.join("\n");
}
