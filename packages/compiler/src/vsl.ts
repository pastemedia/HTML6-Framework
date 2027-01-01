import type { Diagnostic } from "@omega/html6-ir";
import { mapKineEasingToCss, parseKineToKeyframes, transpileKineIrToHtml6, type KineEffect } from "./kine.js";

export interface VslTrackKey {
  timeSeconds: number;
  value: string;
  easing: string;
}

export interface VslTrack {
  target: string;
  property: string;
  keys: VslTrackKey[];
}

export interface VslLayer {
  kind: "rect" | "text" | "image";
  id: string;
  props: Record<string, string>;
}

export interface VslMotionRef {
  id: string;
  src: string;
  target: string;
}

export interface VslAudio {
  id: string;
  src: string;
  startSeconds: number;
  durationSeconds: number;
  gain: number;
  fadeInSeconds: number;
  fadeOutSeconds: number;
}

export interface VslScene {
  id: string;
  startSeconds: number;
  durationSeconds: number;
  layers: VslLayer[];
  tracks: VslTrack[];
  motions: VslMotionRef[];
}

export interface VslTranspileOptions {
  file?: string;
  /** Optional resolver for `motion { src: asset("*.kine" | "*.json") }` files. */
  resolveKine?: (src: string) => string | undefined;
}

export interface VslTranspileResult {
  ok: boolean;
  html: string;
  videoId: string;
  width: number;
  height: number;
  fps: number;
  durationSeconds: number;
  seed?: number;
  scenes: VslScene[];
  audio: VslAudio[];
  diagnostics: Diagnostic[];
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function slugId(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || fallback;
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/[^\r\n]*/g, "$1");
}

function findMatchingBrace(src: string, openIdx: number): number {
  let depth = 0;
  let inStr: string | null = null;
  for (let i = openIdx; i < src.length; i++) {
    const ch = src[i]!;
    if (inStr) {
      if (ch === "\\" && i + 1 < src.length) {
        i++;
        continue;
      }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function parseTimeSeconds(raw: string | undefined, fallback = 0): number {
  if (!raw) return fallback;
  const s = raw.trim().toLowerCase();
  const ms = /^(-?\d+(?:\.\d+)?)\s*ms$/.exec(s);
  if (ms) return Number(ms[1]) / 1000;
  const sec = /^(-?\d+(?:\.\d+)?)\s*s?$/.exec(s);
  if (sec) return Number(sec[1]);
  return fallback;
}

function parseProps(block: string): Record<string, string> {
  const props: Record<string, string> = {};
  let i = 0;
  while (i < block.length) {
    while (i < block.length && /\s/.test(block[i]!)) i++;
    if (i >= block.length) break;
    // Skip nested blocks safely
    const semi = (() => {
      let inStr: string | null = null;
      let paren = 0;
      for (let j = i; j < block.length; j++) {
        const ch = block[j]!;
        if (inStr) {
          if (ch === "\\" && j + 1 < block.length) {
            j++;
            continue;
          }
          if (ch === inStr) inStr = null;
          continue;
        }
        if (ch === '"' || ch === "'") {
          inStr = ch;
          continue;
        }
        if (ch === "(") paren++;
        else if (ch === ")" && paren > 0) paren--;
        else if (ch === ";" && paren === 0) return j;
        else if (ch === "{" && paren === 0) return -1;
      }
      return -1;
    })();
    if (semi === -1) {
      // Advance past nested block or break
      const brace = block.indexOf("{", i);
      if (brace === -1) break;
      const close = findMatchingBrace(block, brace);
      if (close === -1) break;
      i = close + 1;
      continue;
    }
    const stmt = block.slice(i, semi).trim();
    i = semi + 1;
    const colon = stmt.indexOf(":");
    if (colon <= 0) continue;
    const key = stmt.slice(0, colon).trim().toLowerCase();
    const val = stmt.slice(colon + 1).trim();
    if (key && val) props[key] = val;
  }
  return props;
}

function unquote(raw: string | undefined): string {
  if (!raw) return "";
  const s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1);
  }
  return s;
}

function extractAssetPath(raw: string | undefined): string {
  if (!raw) return "";
  const m = /\basset\s*\(\s*["']([^"']+)["']\s*\)/i.exec(raw);
  if (m) return m[1]!;
  return unquote(raw);
}

function parsePairPx(raw: string | undefined): [string, string] | undefined {
  if (!raw) return undefined;
  const parts = raw.trim().split(/\s+/);
  if (parts.length < 2) return undefined;
  return [parts[0]!, parts[1]!];
}

function linearGainToDb(gain: number): number {
  if (!Number.isFinite(gain) || gain <= 0.0001) return -60;
  return Number((20 * Math.log10(gain)).toFixed(2));
}

function isColorToken(val: string | undefined): boolean {
  if (!val) return false;
  return /^(#|rgb|hsl|[a-z]+$)/i.test(val.trim());
}

function buildTrackKeyframesCss(
  layerId: string,
  tracks: VslTrack[]
): { css: string; animationDecls: string[] } {
  const rules: string[] = [];
  const anims: string[] = [];
  tracks.forEach((track, idx) => {
    if (track.keys.length === 0) return;
    const sorted = [...track.keys].sort((a, b) => a.timeSeconds - b.timeSeconds);
    const start = Math.max(0, sorted[0]!.timeSeconds);
    const end = sorted[sorted.length - 1]!.timeSeconds;
    const dur = Math.max(0.05, end - start);
    const animName = `vsl_${layerId.replace(/[^a-zA-Z0-9_]/g, "_")}_${track.property.replace(/[^a-zA-Z0-9_]/g, "_")}_${idx}`;
    const stops = sorted
      .map((k) => {
        const pct = (((k.timeSeconds - start) / dur) * 100).toFixed(2).replace(/\.00$/, "");
        return `  ${pct}% { ${track.property}: ${k.value}; }`;
      })
      .join("\n");
    rules.push(`@keyframes ${animName} {\n${stops}\n}`);
    const easing = sorted[sorted.length - 1]!.easing || "ease-out";
    anims.push(`${animName} ${dur.toFixed(4)}s ${easing} ${start.toFixed(4)}s 1 normal both`);
  });
  return { css: rules.join("\n"), animationDecls: anims };
}

function kineEffectToVslTracks(target: string, effect: KineEffect): VslTrack[] {
  const byProp = new Map<string, VslTrackKey[]>();
  for (const kf of effect.keyframes) {
    for (const [prop, val] of Object.entries(kf.style)) {
      const list = byProp.get(prop) ?? [];
      list.push({ timeSeconds: kf.timeSeconds, value: val, easing: kf.easing });
      byProp.set(prop, list);
    }
  }
  return Array.from(byProp.entries()).map(([property, keys]) => ({
    target,
    property,
    keys
  }));
}

/**
 * Transpiles a `.vsl` (Video Styling Language, `pastemedia/vsl-lang`) document
 * into deterministic, frame-accurate HTML6 markup.
 */
export function transpileVslToHtml6(
  source: string,
  options: VslTranspileOptions = {}
): VslTranspileResult {
  const diagnostics: Diagnostic[] = [];
  const cleaned = stripComments(source);

  // 1. Parse top-level CSS-like `rule .class { ... }` blocks
  const rules = new Map<string, Record<string, string>>();
  const ruleRe = /\brule\s+(\.[a-zA-Z0-9_-]+)\s*\{/g;
  let rMatch: RegExpExecArray | null;
  while ((rMatch = ruleRe.exec(cleaned)) !== null) {
    const className = rMatch[1]!.slice(1);
    const open = rMatch.index + rMatch[0].length - 1;
    const close = findMatchingBrace(cleaned, open);
    if (close === -1) break;
    rules.set(className, parseProps(cleaned.slice(open + 1, close)));
    ruleRe.lastIndex = close + 1;
  }

  // 2. Parse `video <id> { ... }`
  const videoRe = /\bvideo\s+([a-zA-Z0-9_-]+)\s*\{/;
  const vMatch = videoRe.exec(cleaned);
  let videoId = "vsl-film";
  let videoBody = cleaned;
  if (vMatch) {
    videoId = vMatch[1]!;
    const open = vMatch.index + vMatch[0].length - 1;
    const close = findMatchingBrace(cleaned, open);
    if (close !== -1) {
      videoBody = cleaned.slice(open + 1, close);
    }
  } else {
    diagnostics.push({
      code: "VSL_MISSING_VIDEO",
      severity: "warning",
      message: "No top-level `video <id> { ... }` block found; wrapping scenes in default video."
    });
  }

  const videoProps = parseProps(videoBody);
  const sizePair = parsePairPx(videoProps.size);
  const width = sizePair ? Math.max(16, Math.round(parseFloat(sizePair[0]))) : 1280;
  const height = sizePair ? Math.max(16, Math.round(parseFloat(sizePair[1]))) : 720;
  const fps = videoProps.fps ? Math.max(1, Math.round(Number(videoProps.fps))) : 30;
  const durationSeconds = parseTimeSeconds(videoProps.duration, 0);
  const seed = videoProps.seed !== undefined && Number.isFinite(Number(videoProps.seed))
    ? Number(videoProps.seed)
    : undefined;
  const bg = isColorToken(videoProps.background) ? videoProps.background!.trim() : "#11151A";

  // 3. Parse `scene <id> { ... }`
  const scenes: VslScene[] = [];
  const sceneRe = /\bscene\s+([a-zA-Z0-9_-]+)\s*\{/g;
  let sMatch: RegExpExecArray | null;
  while ((sMatch = sceneRe.exec(videoBody)) !== null) {
    const sceneId = sMatch[1]!;
    const open = sMatch.index + sMatch[0].length - 1;
    const close = findMatchingBrace(videoBody, open);
    if (close === -1) break;
    const sBody = videoBody.slice(open + 1, close);
    const sProps = parseProps(sBody);
    const startSeconds = parseTimeSeconds(sProps.start, 0);
    const sDur = Math.max(0.1, parseTimeSeconds(sProps.duration, durationSeconds || 4));

    const layers: VslLayer[] = [];
    const layerRe = /\b(rect|text|image)\s+([a-zA-Z0-9_-]+)\s*\{/g;
    let lMatch: RegExpExecArray | null;
    while ((lMatch = layerRe.exec(sBody)) !== null) {
      const kind = lMatch[1] as "rect" | "text" | "image";
      const id = lMatch[2]!;
      const lOpen = lMatch.index + lMatch[0].length - 1;
      const lClose = findMatchingBrace(sBody, lOpen);
      if (lClose === -1) break;
      layers.push({ kind, id, props: parseProps(sBody.slice(lOpen + 1, lClose)) });
      layerRe.lastIndex = lClose + 1;
    }

    const tracks: VslTrack[] = [];
    const trackRe = /\btrack\s+([a-zA-Z0-9_-]+)\.([a-zA-Z0-9_-]+)\s*\{/g;
    let tMatch: RegExpExecArray | null;
    while ((tMatch = trackRe.exec(sBody)) !== null) {
      const target = tMatch[1]!;
      const property = tMatch[2]!;
      const tOpen = tMatch.index + tMatch[0].length - 1;
      const tClose = findMatchingBrace(sBody, tOpen);
      if (tClose === -1) break;
      const tBody = sBody.slice(tOpen + 1, tClose);
      const keys: VslTrackKey[] = [];
      for (const stmt of tBody.split(";")) {
        const line = stmt.trim();
        if (!line) continue;
        const kMatch = /^key\s+(\d+(?:\.\d+)?(?:ms|s)?)\s*:\s*(.+)$/i.exec(line);
        if (!kMatch) continue;
        const t = parseTimeSeconds(kMatch[1], 0);
        let rest = kMatch[2]!.trim();
        let easing = "linear";
        const easeFn = /\bease\s*\(([^)]+)\)\s*$/i.exec(rest);
        if (easeFn) {
          easing = mapKineEasingToCss(easeFn[1]!);
          rest = rest.slice(0, easeFn.index).trim();
        }
        keys.push({ timeSeconds: t, value: rest, easing });
      }
      if (keys.length > 0) tracks.push({ target, property, keys });
      trackRe.lastIndex = tClose + 1;
    }

    const motions: VslMotionRef[] = [];
    const motionRe = /\bmotion\s+([a-zA-Z0-9_-]+)\s*\{/g;
    let mMatch: RegExpExecArray | null;
    while ((mMatch = motionRe.exec(sBody)) !== null) {
      const id = mMatch[1]!;
      const mOpen = mMatch.index + mMatch[0].length - 1;
      const mClose = findMatchingBrace(sBody, mOpen);
      if (mClose === -1) break;
      const mProps = parseProps(sBody.slice(mOpen + 1, mClose));
      const src = extractAssetPath(mProps.src);
      const target = (mProps.target ?? "").trim();
      if (src && target) {
        motions.push({ id, src, target });
        if (options.resolveKine) {
          const kineRaw = options.resolveKine(src);
          if (kineRaw) {
            const effects = kineRaw.trim().startsWith("{")
              ? transpileKineIrToHtml6(kineRaw).effects
              : parseKineToKeyframes(kineRaw);
            for (const eff of effects) {
              tracks.push(...kineEffectToVslTracks(target, eff));
            }
          }
        }
      }
      motionRe.lastIndex = mClose + 1;
    }

    scenes.push({ id: sceneId, startSeconds, durationSeconds: sDur, layers, tracks, motions });
    sceneRe.lastIndex = close + 1;
  }

  // 4. Parse top-level `audio <id> { ... }`
  const audio: VslAudio[] = [];
  const audioRe = /\baudio\s+([a-zA-Z0-9_-]+)\s*\{/g;
  let aMatch: RegExpExecArray | null;
  while ((aMatch = audioRe.exec(videoBody)) !== null) {
    const id = aMatch[1]!;
    const open = aMatch.index + aMatch[0].length - 1;
    const close = findMatchingBrace(videoBody, open);
    if (close === -1) break;
    const aProps = parseProps(videoBody.slice(open + 1, close));
    audio.push({
      id,
      src: extractAssetPath(aProps.src),
      startSeconds: parseTimeSeconds(aProps.start, 0),
      durationSeconds: parseTimeSeconds(aProps.duration, durationSeconds || 4),
      gain: aProps.gain !== undefined ? Number(aProps.gain) : 1,
      fadeInSeconds: parseTimeSeconds(aProps["fade-in"], 0),
      fadeOutSeconds: parseTimeSeconds(aProps["fade-out"], 0)
    });
    audioRe.lastIndex = close + 1;
  }

  if (scenes.length === 0) {
    diagnostics.push({
      code: "VSL_EMPTY_SCENES",
      severity: "warning",
      message: "No VSL scenes found; emitting a default empty scene."
    });
    scenes.push({
      id: "scene-0",
      startSeconds: 0,
      durationSeconds: Math.max(1, durationSeconds || 2),
      layers: [],
      tracks: [],
      motions: []
    });
  }

  // 5. Emit deterministic HTML6 markup
  const sceneXml: string[] = [];
  for (let sIdx = 0; sIdx < scenes.length; sIdx++) {
    const scene = scenes[sIdx]!;
    const sceneId = slugId(scene.id, `scene-${sIdx}`);
    const sDur = scene.durationSeconds.toFixed(3);
    const items: string[] = [];

    const layerStyles: string[] = [
      `.vsl-canvas { position:relative; width:100%; height:100%; overflow:hidden; background:${bg}; }`
    ];
    const layerNodes: string[] = [];

    for (const layer of scene.layers) {
      const className = unquote(layer.props.class);
      const merged: Record<string, string> = {
        ...(className && rules.has(className) ? rules.get(className)! : {}),
        ...layer.props
      };
      const at = parsePairPx(merged.at) ?? ["0px", "0px"];
      const sz = parsePairPx(merged.size) ?? [`${width}px`, `${height}px`];
      const baseCss: string[] = [
        "position:absolute",
        `left:${at[0]}`,
        `top:${at[1]}`,
        `width:${sz[0]}`,
        `height:${sz[1]}`
      ];
      if (merged.opacity !== undefined) baseCss.push(`opacity:${merged.opacity}`);
      if (merged.radius) baseCss.push(`border-radius:${merged.radius}`);

      const matchingTracks = scene.tracks.filter((t) => t.target === layer.id);
      const { css: kfCss, animationDecls } = buildTrackKeyframesCss(layer.id, matchingTracks);
      if (kfCss) layerStyles.push(kfCss);
      if (animationDecls.length > 0) baseCss.push(`animation:${animationDecls.join(", ")}`);

      const cssClass = `vsl-layer-${slugId(layer.id, "layer")}`;

      if (layer.kind === "rect") {
        if (isColorToken(merged.fill)) baseCss.push(`background:${merged.fill}`);
        layerStyles.push(`.${cssClass} { ${baseCss.join("; ")}; }`);
        layerNodes.push(`<div class="${cssClass}"></div>`);
      } else if (layer.kind === "text") {
        if (isColorToken(merged.fill)) baseCss.push(`color:${merged.fill}`);
        if (merged["font-family"]) baseCss.push(`font-family:${unquote(merged["font-family"])}, 'Noto Sans', sans-serif`);
        if (merged["font-size"]) baseCss.push(`font-size:${merged["font-size"]}`);
        if (merged["font-weight"]) baseCss.push(`font-weight:${merged["font-weight"]}`);
        if (merged.align) baseCss.push(`text-align:${merged.align}`);
        layerStyles.push(`.${cssClass} { ${baseCss.join("; ")}; }`);
        layerNodes.push(`<div class="${cssClass}">${escapeHtml(unquote(merged.content))}</div>`);
      } else if (layer.kind === "image") {
        const src = extractAssetPath(merged.src);
        const fit = merged.fit ? `object-fit:${merged.fit}` : "object-fit:cover";
        layerStyles.push(`.${cssClass} { ${baseCss.join("; ")}; ${fit}; }`);
        layerNodes.push(`<img class="${cssClass}" src="${escapeAttr(src)}" alt="${escapeAttr(layer.id)}" />`);
      }
    }

    items.push(
      `      <h6-graphic id="${escapeAttr(sceneId)}-stage" preset="custom" fullbleed="true" start="0s" end="${sDur}s">\n` +
        `        <style>${layerStyles.join("\n")}</style>\n` +
        `        <div class="vsl-canvas">\n          ` +
        layerNodes.join("\n          ") +
        `\n        </div>\n` +
        `      </h6-graphic>`
    );

    // Attach top-level audio overlapping this scene to the first scene (or matching scene start)
    if (sIdx === 0) {
      for (const clip of audio) {
        const end = Math.min(scene.durationSeconds, clip.startSeconds + clip.durationSeconds);
        const endSec = Math.max(clip.startSeconds + 0.05, end);
        const gainDb = linearGainToDb(clip.gain);
        items.push(
          `      <h6-music id="${escapeAttr(slugId(clip.id, "vsl-audio"))}" src="${escapeAttr(clip.src)}" ` +
            `start="${clip.startSeconds.toFixed(3)}s" end="${endSec.toFixed(3)}s" gain="${gainDb}" ` +
            `fade-in="${clip.fadeInSeconds.toFixed(3)}s" fade-out="${clip.fadeOutSeconds.toFixed(3)}s"></h6-music>`
        );
      }
    }

    sceneXml.push(
      `  <h6-scene id="${escapeAttr(sceneId)}" duration="${sDur}s">\n` +
        `    <h6-timeline>\n` +
        items.join("\n") +
        `\n    </h6-timeline>\n` +
        `  </h6-scene>`
    );
  }

  const seedAttr = seed !== undefined ? ` seed="${seed}"` : "";
  const html =
    `<h6-film id="${escapeAttr(slugId(videoId, "vsl-film"))}" fps="${fps}" width="${width}" height="${height}"${seedAttr}>\n` +
    sceneXml.join("\n") +
    `\n</h6-film>\n`;

  const totalDuration =
    durationSeconds > 0
      ? durationSeconds
      : scenes.reduce((acc, s) => acc + s.durationSeconds, 0);

  return {
    ok: !diagnostics.some((d) => d.severity === "error"),
    html,
    videoId,
    width,
    height,
    fps,
    durationSeconds: totalDuration,
    ...(seed !== undefined ? { seed } : {}),
    scenes,
    audio,
    diagnostics
  };
}
