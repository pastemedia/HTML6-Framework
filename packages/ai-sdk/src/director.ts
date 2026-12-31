import type { Diagnostic } from "@omega/html6-ir";
import { compileHtml6, desugarShorthandHtml6, isShorthandHtml6 } from "@omega/html6-compiler";
import { validateShotContinuity } from "@omega/html6-camera";
import type { AssetResolver } from "@omega/html6-assets";

export interface ScreenplayCompileOptions {
  filmId?: string;
  fps?: number;
  width?: number;
  height?: number;
  theme?: string;
  assetResolver?: AssetResolver;
}

export interface ScreenplayBeat {
  kind: "shot" | "action" | "dialogue";
  actor?: string;
  clip?: string;
  framing?: string;
  motion?: string;
  emotion?: string;
  text?: string;
  durationSec: number;
}

export interface ScreenplayScenePlan {
  id: string;
  heading: string;
  lightClass: string;
  weather?: string;
  actors: string[];
  beats: ScreenplayBeat[];
}

export interface ScreenplayCompileResult {
  html: string;
  scenes: ScreenplayScenePlan[];
  ok: boolean;
  diagnostics: Diagnostic[];
  continuityWarnings: Diagnostic[];
}

function slug(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "scene";
}

function lightFromHeading(heading: string): string {
  const h = heading.toUpperCase();
  if (h.includes("NIGHT") || h.includes("MOON")) return "light-moonlight";
  if (h.includes("DAWN") || h.includes("SUNRISE")) return "light-dawn";
  if (h.includes("DUSK") || h.includes("TWILIGHT")) return "light-dusk";
  if (h.includes("GOLDEN") || h.includes("SUNSET")) return "light-golden-hour";
  if (h.includes("NEON") || h.includes("CYBER")) return "light-neon";
  if (h.includes("NOIR")) return "light-noir";
  if (h.includes("INT.")) return "light-studio";
  return "light-golden-hour";
}

function weatherFromHeading(heading: string): string | undefined {
  const h = heading.toUpperCase();
  if (h.includes("RAIN") || h.includes("STORM")) return "rain";
  if (h.includes("SNOW") || h.includes("WINTER")) return "snow";
  if (h.includes("DUST")) return "dust";
  return undefined;
}

/**
 * Deterministic Screenplay -> Scene Breakdown -> Asset Retrieval -> Shot Plan -> HTML6 Compiler (Spec §11).
 * Works 100% offline with zero external LLM API calls.
 */
export function screenplayToHtml6(screenplay: string, options: ScreenplayCompileOptions = {}): ScreenplayCompileResult {
  const lines = screenplay.split(/\r?\n/).map((l) => l.trim());
  let title = "Untitled HTML6 Film";
  let theme = options.theme ?? "anime";
  const scenes: ScreenplayScenePlan[] = [];
  let current: ScreenplayScenePlan | undefined;

  const ensureScene = (heading = "EXT. VILLAGE - GOLDEN HOUR") => {
    if (!current) {
      const idx = scenes.length + 1;
      const w = weatherFromHeading(heading);
      current = {
        id: `scene-${idx}-${slug(heading).slice(0, 18)}`,
        heading,
        lightClass: lightFromHeading(heading),
        ...(w ? { weather: w } : {}),
        actors: [],
        beats: []
      };
      scenes.push(current);
    }
    return current;
  };

  for (const line of lines) {
    if (!line || line.startsWith("#")) {
      const mTitle = /^#\s+(.+)$/.exec(line);
      if (mTitle && title === "Untitled HTML6 Film") title = mTitle[1]!.trim();
      continue;
    }

    const titleMatch = /^TITLE:\s*(.+)$/i.exec(line);
    if (titleMatch) {
      title = titleMatch[1]!.trim();
      continue;
    }
    const themeMatch = /^THEME:\s*([a-z0-9-]+)$/i.exec(line);
    if (themeMatch) {
      theme = themeMatch[1]!.toLowerCase();
      continue;
    }

    if (/^(INT\.|EXT\.|INT\/EXT\.)/i.test(line)) {
      current = undefined;
      ensureScene(line);
      continue;
    }

    const shotMatch = /^\[SHOT:\s*([^,\]]+)(?:,\s*([^\]]+))?\]$/i.exec(line);
    if (shotMatch) {
      const sc = ensureScene();
      sc.beats.push({
        kind: "shot",
        framing: shotMatch[1]!.trim().toLowerCase(),
        motion: shotMatch[2]?.trim().toLowerCase() ?? "dolly-in",
        durationSec: 4
      });
      continue;
    }

    const actionMatch = /^\[ACTION:\s*([a-z0-9_-]+)\s+([a-z0-9_-]+)(?:\s+(\d+(?:\.\d+)?)s)?\]$/i.exec(line);
    if (actionMatch) {
      const sc = ensureScene();
      const actor = actionMatch[1]!.toLowerCase();
      if (!sc.actors.includes(actor)) sc.actors.push(actor);
      sc.beats.push({
        kind: "action",
        actor,
        clip: actionMatch[2]!.toLowerCase(),
        durationSec: Number(actionMatch[3] ?? 4)
      });
      continue;
    }

    const dlgMatch = /^([A-Z][A-Z0-9_-]*)(?:\s*\(([a-z]+)\))?:\s*(.+)$/.exec(line);
    if (dlgMatch) {
      const sc = ensureScene();
      const actor = dlgMatch[1]!.toLowerCase();
      const emotion = dlgMatch[2]?.toLowerCase();
      const text = dlgMatch[3]!.trim();
      if (!sc.actors.includes(actor)) sc.actors.push(actor);
      const estSec = Math.max(2.5, Math.min(6, Math.ceil(text.split(/\s+/).length * 0.45)));
      sc.beats.push({
        kind: "dialogue",
        actor,
        ...(emotion ? { emotion } : {}),
        text,
        durationSec: estSec
      });
    }
  }

  if (scenes.length === 0) {
    ensureScene("EXT. VILLAGE - GOLDEN HOUR");
  }

  // Resolve available assets from AssetResolver if provided, else use canonical starter URIs
  const resolveModelUri = (preferredId: string, fallback: string): string => {
    if (!options.assetResolver) return fallback;
    const hit = options.assetResolver.search(preferredId)[0];
    return hit ? `asset:${hit.id}@${hit.version}` : fallback;
  };

  const worldUri = resolveModelUri("village", "asset:village@1");
  const musicUri = resolveModelUri("music-theme", "asset:music-theme@1");
  const filmId = options.filmId ?? slug(title);
  const fps = options.fps ?? 24;
  const width = options.width ?? 1920;
  const height = options.height ?? 1080;

  const sceneHtmlBlocks: string[] = [];
  let lineIdx = 1;

  scenes.forEach((sc, sIdx) => {
    if (sc.actors.length === 0) sc.actors.push("hero");
    const actorTags = sc.actors.map((a, idx) => {
      const actorId = `${a}-s${sIdx + 1}`;
      const assetUri = idx % 2 === 0 ? resolveModelUri(a, "asset:hero@1") : resolveModelUri(a, "asset:companion@1");
      const xPos = sc.actors.length === 1 ? 0 : idx === 0 ? -0.9 : 0.9;
      const yaw = sc.actors.length === 1 ? 0 : idx === 0 ? 65 : -65;
      const otherActor = sc.actors.length > 1 ? `${sc.actors[idx === 0 ? 1 : 0]!}-s${sIdx + 1}` : undefined;
      return `      <h6-actor id="${actorId}" src="${assetUri}" position="${xPos} 0 0" rotation="0 ${yaw} 0"${otherActor ? ` look-at="${otherActor}"` : ""}></h6-actor>`;
    });

    const primaryActorId = `${sc.actors[0]!}-s${sIdx + 1}`;
    const secondaryActorId = sc.actors[1] ? `${sc.actors[1]!}-s${sIdx + 1}` : undefined;

    const camTags = [
      `    <h6-camera id="cam-wide-s${sIdx + 1}" target="${primaryActorId}"${secondaryActorId ? ` secondary-target="${secondaryActorId}"` : ""} class="lens-35 ${secondaryActorId ? "shot-two-shot" : "shot-wide"}"></h6-camera>`,
      `    <h6-camera id="cam-med-s${sIdx + 1}" target="${primaryActorId}" class="lens-50 shot-medium"></h6-camera>`
    ];
    if (secondaryActorId) {
      camTags.push(
        `    <h6-camera id="cam-cu-b-s${sIdx + 1}" target="${secondaryActorId}" class="lens-85 shot-closeup"></h6-camera>`
      );
    }

    const timelineLines: string[] = [];
    let cursorSec = 0;
    let shotCount = 0;

    for (const beat of sc.beats) {
      const start = cursorSec;
      const end = cursorSec + beat.durationSec;
      if (beat.kind === "action" && beat.actor) {
        const targetId = `${beat.actor}-s${sIdx + 1}`;
        timelineLines.push(
          `      <h6-action id="act-s${sIdx + 1}-${++shotCount}" target="${targetId}" clip="${beat.clip ?? "walk"}" start="${start}s" end="${end}s"></h6-action>`
        );
        timelineLines.push(
          `      <h6-shot id="shot-s${sIdx + 1}-${shotCount}" camera="cam-wide-s${sIdx + 1}" start="${start}s" end="${end}s" class="move-dolly-in"></h6-shot>`
        );
        cursorSec = end;
      } else if (beat.kind === "dialogue" && beat.actor) {
        const actorId = `${beat.actor}-s${sIdx + 1}`;
        const camId = actorId === secondaryActorId ? `cam-cu-b-s${sIdx + 1}` : `cam-med-s${sIdx + 1}`;
        const audioAsset = `asset:line0${((lineIdx - 1) % 4) + 1}@1`;
        lineIdx++;
        const shotId = ++shotCount;
        timelineLines.push(
          `      <h6-shot id="shot-s${sIdx + 1}-${shotId}" camera="${camId}" start="${start}s" end="${end}s" class="move-static"></h6-shot>`
        );
        timelineLines.push(
          `      <h6-dialogue id="dlg-s${sIdx + 1}-${shotId}" actor="${actorId}" start="${start}s" end="${end}s" lang="en" src="${audioAsset}" visemes="asset:viseme-line01@1">${beat.text ?? ""}</h6-dialogue>`
        );
        if (beat.emotion) {
          timelineLines.push(
            `      <h6-action id="emo-s${sIdx + 1}-${shotId}" target="${actorId}" clip="idle" start="${start}s" end="${end}s" emotion="${beat.emotion}"></h6-action>`
          );
        }
        cursorSec = end;
      } else if (beat.kind === "shot") {
        const shotId = ++shotCount;
        const motionCls = `move-${beat.motion ?? "dolly-in"}`;
        timelineLines.push(
          `      <h6-shot id="shot-s${sIdx + 1}-${shotId}" camera="cam-wide-s${sIdx + 1}" start="${start}s" end="${end}s" class="${motionCls}"></h6-shot>`
        );
        cursorSec = end;
      }
    }

    const totalDur = Math.max(4, cursorSec);
    if (shotCount === 0) {
      timelineLines.push(
        `      <h6-shot id="shot-s${sIdx + 1}-default" camera="cam-wide-s${sIdx + 1}" start="0s" end="${totalDur}s" class="move-dolly-in"></h6-shot>`
      );
    }
    timelineLines.push(
      `      <h6-music id="music-s${sIdx + 1}" src="${musicUri}" start="0s" end="${totalDur}s" gain="-11" loop="true"></h6-music>`
    );

    sceneHtmlBlocks.push(`  <!-- ${sc.heading} -->
  <h6-scene id="${sc.id}" duration="${totalDur}s"${sc.weather ? ` weather="${sc.weather}"` : ""}>
    <h6-layer kind="world">
      <h6-world id="world-s${sIdx + 1}" src="${worldUri}"></h6-world>
${actorTags.join("\n")}
    </h6-layer>
    <h6-light id="light-s${sIdx + 1}" class="${sc.lightClass} shadow-soft"></h6-light>
${camTags.join("\n")}
    <h6-timeline>
${timelineLines.join("\n")}
    </h6-timeline>
    <h6-layer kind="overlay">
      <h6-subtitle id="subs-s${sIdx + 1}" class="subtitle-cinema"></h6-subtitle>
    </h6-layer>
  </h6-scene>`);
  });

  const joinedScenes = sceneHtmlBlocks.join(`\n  <h6-transition type="crossfade" duration="0.5s"></h6-transition>\n`);
  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <title>${title}</title>
</head>
<body>
<h6-film id="${filmId}" title="${title}" fps="${fps}" width="${width}" height="${height}" class="theme-${theme} quality-auto">
${joinedScenes}
</h6-film>
</body>
</html>
`;

  const compiled = compileHtml6(html, { strict: true, offline: true });
  const continuityWarnings = compiled.ir ? validateShotContinuity(compiled.ir) : [];

  return {
    html,
    scenes,
    ok: compiled.ok,
    diagnostics: compiled.diagnostics,
    continuityWarnings
  };
}

export interface RepairSceneResult {
  repairedHtml: string;
  fixesApplied: string[];
  ok: boolean;
  diagnostics: Diagnostic[];
}

/**
 * Deterministic auto-repair loop for common LLM-generated HTML6 defects (Spec §11).
 */
export function repairSceneHtml(rawHtml: string): RepairSceneResult {
  let html = rawHtml;
  const fixesApplied: string[] = [];

  if (isShorthandHtml6(html)) {
    html = desugarShorthandHtml6(html);
    fixesApplied.push("Desugared shorthand <film> tags to canonical <h6-*> custom elements.");
  }

  // Ensure <h6-film> has required id, fps, width, height
  html = html.replace(/<h6-film\b([^>]*)>/i, (_m, attrs: string) => {
    let a = attrs;
    if (!/\bid\s*=/i.test(a)) {
      a += ' id="repaired-film"';
      fixesApplied.push('Added missing id="repaired-film" on <h6-film>.');
    }
    if (!/\bfps\s*=/i.test(a)) {
      a += ' fps="24"';
      fixesApplied.push('Added missing fps="24" on <h6-film>.');
    }
    if (!/\bwidth\s*=/i.test(a)) {
      a += ' width="1920"';
      fixesApplied.push('Added missing width="1920" on <h6-film>.');
    }
    if (!/\bheight\s*=/i.test(a)) {
      a += ' height="1080"';
      fixesApplied.push('Added missing height="1080" on <h6-film>.');
    }
    return `<h6-film${a}>`;
  });

  // Ensure <h6-scene> elements have required id and duration
  let scCounter = 1;
  html = html.replace(/<h6-scene\b([^>]*)>/gi, (_m, attrs: string) => {
    let a = attrs;
    if (!/\bid\s*=/i.test(a)) {
      a += ` id="scene-${scCounter++}"`;
      fixesApplied.push("Added missing id on <h6-scene>.");
    }
    if (!/\bduration\s*=/i.test(a)) {
      a += ' duration="5s"';
      fixesApplied.push('Added missing duration="5s" on <h6-scene>.');
    }
    return `<h6-scene${a}>`;
  });

  const compiled = compileHtml6(html, { strict: true, offline: true });
  return {
    repairedHtml: html,
    fixesApplied,
    ok: compiled.ok,
    diagnostics: compiled.diagnostics
  };
}
