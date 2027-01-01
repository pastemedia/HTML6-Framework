import type { Diagnostic } from "@omega/html6-ir";

export interface KineKeyframe {
  offset: number; // 0..1
  timeSeconds: number;
  easing: string;
  style: Record<string, string>;
}

export interface KineEffect {
  id: string;
  selector: string;
  startSeconds: number;
  durationSeconds: number;
  easing: string;
  iterations: number;
  fill: string;
  direction: string;
  keyframes: KineKeyframe[];
}

export interface KineScene {
  id: string;
  bind?: string;
  startSeconds: number;
  durationSeconds: number;
  effects: KineEffect[];
}

export interface KineProject {
  name: string;
  width: number;
  height: number;
  fps: number;
  seed?: number;
}

export interface KineTranspileResult {
  ok: boolean;
  html: string;
  project: KineProject;
  scenes: KineScene[];
  effects: KineEffect[];
  diagnostics: Diagnostic[];
}

export interface KineTranspileOptions {
  file?: string;
  /** Optional default canvas width when omitted in source. */
  defaultWidth?: number;
  /** Optional default canvas height when omitted in source. */
  defaultHeight?: number;
  /** Optional default fps when omitted in source. */
  defaultFps?: number;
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

function parseTimeSeconds(raw: string | undefined, fallback = 0): number {
  if (!raw) return fallback;
  const s = raw.trim().toLowerCase();
  const ms = /^(-?\d+(?:\.\d+)?)\s*ms$/.exec(s);
  if (ms) return Number(ms[1]) / 1000;
  const sec = /^(-?\d+(?:\.\d+)?)\s*s?$/.exec(s);
  if (sec) return Number(sec[1]);
  return fallback;
}

function parseRational(val: unknown, fallback = 0): number {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (Array.isArray(val) && val.length === 2) {
    const n = Number(val[0]);
    const d = Number(val[1]);
    if (Number.isFinite(n) && Number.isFinite(d) && d !== 0) return n / d;
  }
  if (val && typeof val === "object") {
    const obj = val as Record<string, unknown>;
    if ("n" in obj && "d" in obj) {
      const n = Number(obj.n);
      const d = Number(obj.d);
      if (Number.isFinite(n) && Number.isFinite(d) && d !== 0) return n / d;
    }
    if ("num" in obj && "den" in obj) {
      const n = Number(obj.num);
      const d = Number(obj.den);
      if (Number.isFinite(n) && Number.isFinite(d) && d !== 0) return n / d;
    }
  }
  return fallback;
}

export function mapKineEasingToCss(raw: unknown): string {
  if (typeof raw === "string") {
    const v = raw.trim().toLowerCase();
    switch (v) {
      case "out-cubic":
      case "ease-out-cubic":
        return "cubic-bezier(0.33, 1, 0.68, 1)";
      case "in-cubic":
      case "ease-in-cubic":
        return "cubic-bezier(0.32, 0, 0.67, 0)";
      case "in-out-cubic":
      case "ease-in-out-cubic":
        return "cubic-bezier(0.65, 0, 0.35, 1)";
      case "step":
      case "steps":
        return "steps(1, end)";
      default:
        return v || "ease-out";
    }
  }
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.css === "string" && obj.css.trim()) return obj.css.trim();
    if (Array.isArray(obj.points) && obj.points.length === 4) {
      return `cubic-bezier(${obj.points.join(", ")})`;
    }
    if (obj.kind === "linear") return "linear";
  }
  return "ease-out";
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

function parseCssDeclarations(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of block.split(";")) {
    const idx = part.indexOf(":");
    if (idx <= 0) continue;
    const prop = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (prop && val) out[prop] = val;
  }
  return out;
}

function substituteVars(value: string, vars: Record<string, string>): string {
  return value.replace(/\$([a-zA-Z_][a-zA-Z0-9_]*)/g, (_m, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name) ? vars[name]! : `$${name}`
  );
}

interface KineMotionDef {
  name: string;
  params: Array<{ name: string; defaultValue?: string }>;
  from: Record<string, string>;
  to: Record<string, string>;
  durationSeconds: number;
  durationExpr: string;
  easing: string;
}

function parseMotionDef(name: string, paramList: string, body: string): KineMotionDef {
  const params: Array<{ name: string; defaultValue?: string }> = [];
  if (paramList.trim()) {
    for (const part of paramList.split(",")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf("=");
      if (eq > 0) {
        params.push({
          name: trimmed.slice(0, eq).trim(),
          defaultValue: trimmed.slice(eq + 1).trim()
        });
      } else {
        params.push({ name: trimmed });
      }
    }
  }
  let from: Record<string, string> = {};
  let to: Record<string, string> = {};
  const fromMatch = /\bfrom\s*\{([^}]*)\}/i.exec(body);
  if (fromMatch) from = parseCssDeclarations(fromMatch[1]!);
  const toMatch = /\bto\s*\{([^}]*)\}/i.exec(body);
  if (toMatch) to = parseCssDeclarations(toMatch[1]!);

  const durMatch = /\bduration\s*:\s*([^;]+);/i.exec(body);
  const durationExpr = durMatch ? durMatch[1]!.trim() : "0.5s";
  const easeMatch = /\bease(?:ing)?\s*:\s*([^;]+);/i.exec(body);
  const easing = easeMatch ? mapKineEasingToCss(easeMatch[1]!) : "ease-out";

  return {
    name,
    params,
    from,
    to,
    durationSeconds: parseTimeSeconds(durationExpr, 0.5),
    durationExpr,
    easing
  };
}

/**
 * Parses standalone Kine bridge blocks like:
 * ```kine
 * animate opacity {
 *   0s: 0;
 *   1.2s: 1 ease(out-cubic);
 * }
 * ```
 * used in VSL ↔ Kine interop (`examples/gsl_kine_bridge/intro.kine`).
 */
export function parseKineToKeyframes(source: string): KineEffect[] {
  const cleaned = stripComments(source);
  const effects: KineEffect[] = [];
  const re = /\banimate\s+([a-zA-Z0-9_-]+)\s*\{/g;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = re.exec(cleaned)) !== null) {
    const prop = match[1]!;
    const openBrace = match.index + match[0].length - 1;
    const closeBrace = findMatchingBrace(cleaned, openBrace);
    if (closeBrace === -1) break;
    const body = cleaned.slice(openBrace + 1, closeBrace);
    const entries: Array<{ t: number; val: string; easing: string }> = [];
    for (const stmt of body.split(";")) {
      const s = stmt.trim();
      if (!s) continue;
      const lineMatch = /^(\d+(?:\.\d+)?(?:ms|s)?)\s*:\s*(.+)$/i.exec(s);
      if (!lineMatch) continue;
      const t = parseTimeSeconds(lineMatch[1]!, 0);
      let rest = lineMatch[2]!.trim();
      let easing = "linear";
      const easeFn = /\bease\s*\(([^)]+)\)\s*$/i.exec(rest);
      if (easeFn) {
        easing = mapKineEasingToCss(easeFn[1]!);
        rest = rest.slice(0, easeFn.index).trim();
      }
      entries.push({ t, val: rest, easing });
    }
    if (entries.length > 0) {
      entries.sort((a, b) => a.t - b.t);
      const startSeconds = entries[0]!.t;
      const endSeconds = entries[entries.length - 1]!.t;
      const durationSeconds = Math.max(0.001, endSeconds - startSeconds);
      const keyframes: KineKeyframe[] = entries.map((e) => ({
        offset: Math.max(0, Math.min(1, (e.t - startSeconds) / durationSeconds)),
        timeSeconds: e.t,
        easing: e.easing,
        style: { [prop]: e.val }
      }));
      effects.push({
        id: `kine-${prop}-${idx++}`,
        selector: prop,
        startSeconds,
        durationSeconds,
        easing: entries[entries.length - 1]!.easing,
        iterations: 1,
        fill: "both",
        direction: "normal",
        keyframes
      });
    }
    re.lastIndex = closeBrace + 1;
  }
  return effects;
}

function renderKeyframesCss(animName: string, effect: KineEffect): string {
  const stops = effect.keyframes
    .map((kf) => {
      const pct = (kf.offset * 100).toFixed(2).replace(/\.00$/, "");
      const decls = Object.entries(kf.style)
        .map(([k, v]) => `${k}: ${v}`)
        .join("; ");
      return `  ${pct}% { ${decls}; }`;
    })
    .join("\n");
  return `@keyframes ${animName} {\n${stops}\n}`;
}

function buildHtml6FromKine(
  project: KineProject,
  scenes: KineScene[],
  diagnostics: Diagnostic[]
): KineTranspileResult {
  const filmId = slugId(project.name, "kine-film");
  const allEffects = scenes.flatMap((s) => s.effects);
  const sceneXml: string[] = [];

  for (const scene of scenes) {
    const dur = Math.max(0.1, scene.durationSeconds);
    const graphicsXml: string[] = [];
    for (let i = 0; i < scene.effects.length; i++) {
      const eff = scene.effects[i]!;
      const gId = slugId(eff.id, `kine-eff-${i}`);
      const animName = `kine_anim_${gId.replace(/[^a-zA-Z0-9_]/g, "_")}`;
      const start = Math.max(0, eff.startSeconds);
      const effDur = Math.max(0.05, eff.durationSeconds);
      const end = Math.max(start + 0.05, dur);
      const css = [
        renderKeyframesCss(animName, eff),
        `.kine-stage { position:relative; width:100%; height:100%; display:flex; align-items:center; justify-content:center; }`,
        `.kine-item { font-family:'Noto Sans',system-ui,sans-serif; font-weight:700; font-size:48px; color:#f8fafc; padding:18px 28px; border-radius:16px; background:rgba(15,23,42,0.55); border:1px solid rgba(148,163,184,0.3); animation:${animName} ${effDur.toFixed(4)}s ${eff.easing} ${start.toFixed(4)}s ${eff.iterations} ${eff.direction} ${eff.fill}; }`
      ].join("\n");
      const label = escapeHtml(eff.selector);
      graphicsXml.push(
        `      <h6-graphic id="${escapeAttr(gId)}" preset="custom" fullbleed="true" start="0s" end="${end.toFixed(3)}s">\n` +
          `        <style>${css}</style>\n` +
          `        <div class="kine-stage" data-kine-selector="${escapeAttr(eff.selector)}">\n` +
          `          <div class="kine-item">${label}</div>\n` +
          `        </div>\n` +
          `      </h6-graphic>`
      );
    }

    sceneXml.push(
      `  <h6-scene id="${escapeAttr(slugId(scene.id, "kine-scene"))}" duration="${dur.toFixed(3)}s">\n` +
        `    <h6-timeline>\n` +
        graphicsXml.join("\n") +
        `\n    </h6-timeline>\n` +
        `  </h6-scene>`
    );
  }

  const seedAttr = project.seed !== undefined ? ` seed="${project.seed}"` : "";
  const html =
    `<h6-film id="${escapeAttr(filmId)}" fps="${project.fps}" width="${project.width}" height="${project.height}"${seedAttr}>\n` +
    sceneXml.join("\n") +
    `\n</h6-film>\n`;

  return {
    ok: !diagnostics.some((d) => d.severity === "error"),
    html,
    project,
    scenes,
    effects: allEffects,
    diagnostics
  };
}

/**
 * Transpiles a canonical `KineIR v1` JSON document (`kine.ir.json`) into deterministic HTML6 markup.
 */
export function transpileKineIrToHtml6(
  input: string | Record<string, unknown>,
  options: KineTranspileOptions = {}
): KineTranspileResult {
  const diagnostics: Diagnostic[] = [];
  let parsed: Record<string, unknown>;
  if (typeof input === "string") {
    try {
      parsed = JSON.parse(input) as Record<string, unknown>;
    } catch (err) {
      diagnostics.push({
        code: "KINE_INVALID_JSON",
        severity: "error",
        message: `Failed to parse KineIR v1 JSON: ${(err as Error).message}`
      });
      return {
        ok: false,
        html: "",
        project: { name: "invalid", width: 1280, height: 720, fps: 30 },
        scenes: [],
        effects: [],
        diagnostics
      };
    }
  } else {
    parsed = input;
  }

  const projObj = (parsed.project ?? {}) as Record<string, unknown>;
  const canvas = Array.isArray(projObj.canvas) ? projObj.canvas : [];
  const project: KineProject = {
    name: typeof projObj.name === "string" ? projObj.name : "kine-film",
    width: Number(canvas[0]) || options.defaultWidth || 1280,
    height: Number(canvas[1]) || options.defaultHeight || 720,
    fps: Math.max(1, Math.round(parseRational(projObj.fps, options.defaultFps || 30))),
    ...(typeof projObj.seed === "number" ? { seed: projObj.seed } : {})
  };

  const rawScenes = Array.isArray(parsed.scenes) ? parsed.scenes : [];
  const scenes: KineScene[] = rawScenes.map((rs, sIdx) => {
    const s = (rs ?? {}) as Record<string, unknown>;
    const startSeconds = parseRational(s.start, 0);
    const durationSeconds = Math.max(0.1, parseRational(s.duration, 4));
    const rawEffects = Array.isArray(s.effects) ? s.effects : [];
    const effects: KineEffect[] = rawEffects.map((re, eIdx) => {
      const e = (re ?? {}) as Record<string, unknown>;
      const effStart = parseRational(e.start, 0);
      const effDur = Math.max(0.05, parseRational(e.duration, 0.5));
      const rawKfs = Array.isArray(e.keyframes) ? e.keyframes : [];
      const keyframes: KineKeyframe[] = rawKfs.map((rk) => {
        const kf = (rk ?? {}) as Record<string, unknown>;
        const offset = typeof kf.offset === "number" ? kf.offset : 0;
        const styleObj = (kf.style ?? {}) as Record<string, unknown>;
        const style: Record<string, string> = {};
        for (const [k, v] of Object.entries(styleObj)) {
          style[k] = String(v);
        }
        return {
          offset,
          timeSeconds: effStart + effDur * offset,
          easing: mapKineEasingToCss(kf.easing ?? e.easing),
          style
        };
      });
      return {
        id: typeof e.id === "string" ? e.id : `eff-${sIdx}-${eIdx}`,
        selector: typeof e.selector === "string" ? e.selector : `layer-${eIdx}`,
        startSeconds: effStart,
        durationSeconds: effDur,
        easing: mapKineEasingToCss(e.easing),
        iterations: typeof e.iterations === "number" && e.iterations > 0 ? e.iterations : 1,
        fill: typeof e.fill === "string" ? e.fill : "both",
        direction: typeof e.direction === "string" ? e.direction : "normal",
        keyframes
      };
    });
    return {
      id: typeof s.id === "string" ? s.id : `scene-${sIdx}`,
      ...(typeof s.bind === "string" ? { bind: s.bind } : {}),
      startSeconds,
      durationSeconds,
      effects
    };
  });

  if (scenes.length === 0) {
    diagnostics.push({
      code: "KINE_EMPTY_SCENES",
      severity: "warning",
      message: "KineIR document contains no scenes; emitting a default 2s empty scene."
    });
    scenes.push({ id: "scene-0", startSeconds: 0, durationSeconds: 2, effects: [] });
  }

  return buildHtml6FromKine(project, scenes, diagnostics);
}

/**
 * Transpiles a `.kine` source file (or `KineIR v1` JSON string) into deterministic HTML6 markup.
 */
export function transpileKineToHtml6(
  source: string,
  options: KineTranspileOptions = {}
): KineTranspileResult {
  const trimmed = source.trim();
  if (trimmed.startsWith("{")) {
    return transpileKineIrToHtml6(trimmed, options);
  }

  const diagnostics: Diagnostic[] = [];
  const cleaned = stripComments(source);

  // 1. Parse project block
  const project: KineProject = {
    name: "kine-film",
    width: options.defaultWidth ?? 1280,
    height: options.defaultHeight ?? 720,
    fps: options.defaultFps ?? 30
  };
  const projRe = /\bproject\s+(?:"([^"]+)"|'([^']+)'|([a-zA-Z0-9_-]+))\s*\{/;
  const projMatch = projRe.exec(cleaned);
  if (projMatch) {
    project.name = (projMatch[1] ?? projMatch[2] ?? projMatch[3] ?? "kine-film").trim();
    const open = projMatch.index + projMatch[0].length - 1;
    const close = findMatchingBrace(cleaned, open);
    if (close !== -1) {
      const body = cleaned.slice(open + 1, close);
      const canvasMatch = /\bcanvas\s*:\s*(\d+)\s*x\s*(\d+)\s*;/i.exec(body);
      if (canvasMatch) {
        project.width = Number(canvasMatch[1]);
        project.height = Number(canvasMatch[2]);
      }
      const fpsMatch = /\bfps\s*:\s*(\d+(?:\.\d+)?)\s*;/i.exec(body);
      if (fpsMatch) project.fps = Math.max(1, Math.round(Number(fpsMatch[1])));
      const seedMatch = /\bseed\s*:\s*(\d+)\s*;/i.exec(body);
      if (seedMatch) project.seed = Number(seedMatch[1]);
    }
  }

  // 2. Parse reusable motion definitions
  const motions = new Map<string, KineMotionDef>();
  const motionRe = /\bmotion\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)\s*\{/g;
  let mMatch: RegExpExecArray | null;
  while ((mMatch = motionRe.exec(cleaned)) !== null) {
    const open = mMatch.index + mMatch[0].length - 1;
    const close = findMatchingBrace(cleaned, open);
    if (close === -1) break;
    const def = parseMotionDef(mMatch[1]!, mMatch[2]!, cleaned.slice(open + 1, close));
    motions.set(def.name, def);
    motionRe.lastIndex = close + 1;
  }

  // 3. Parse scene blocks
  const scenes: KineScene[] = [];
  const sceneRe = /\bscene\s+([a-zA-Z_][a-zA-Z0-9_-]*)\s*(?:\(([^)]*)\))?[^{]*\{/g;
  let sMatch: RegExpExecArray | null;
  let effCounter = 0;
  while ((sMatch = sceneRe.exec(cleaned)) !== null) {
    const sceneId = sMatch[1]!;
    const params = sMatch[2] ?? "";
    const durMatch = /\bduration\s*:\s*([^,)]+)/i.exec(params);
    const durationSeconds = durMatch ? parseTimeSeconds(durMatch[1], 4) : 4;
    const open = sMatch.index + sMatch[0].length - 1;
    const close = findMatchingBrace(cleaned, open);
    if (close === -1) break;
    const body = cleaned.slice(open + 1, close);

    const effects: KineEffect[] = [];

    // animate "<selector>" using <motion>(<args>) at <time>;
    const animUseRe =
      /\banimate\s+(?:"([^"]+)"|'([^']+)')\s+using\s+([a-zA-Z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)\s*(?:at\s+([^;\s]+))?\s*;/g;
    let aMatch: RegExpExecArray | null;
    while ((aMatch = animUseRe.exec(body)) !== null) {
      const selector = (aMatch[1] ?? aMatch[2] ?? "").trim();
      const motionName = aMatch[3]!;
      const rawArgs = aMatch[4]!.trim();
      const startSeconds = parseTimeSeconds(aMatch[5], 0);
      const def = motions.get(motionName);
      if (!def) {
        diagnostics.push({
          code: "KINE_UNKNOWN_MOTION",
          severity: "warning",
          message: `Unknown motion "${motionName}" referenced in scene "${sceneId}".`
        });
        continue;
      }
      const vars: Record<string, string> = {};
      const argVals = rawArgs ? rawArgs.split(",").map((v) => v.trim()) : [];
      def.params.forEach((p, idx) => {
        if (argVals[idx] !== undefined && argVals[idx] !== "") {
          vars[p.name] = argVals[idx]!;
        } else if (p.defaultValue !== undefined) {
          vars[p.name] = p.defaultValue;
        }
      });
      const fromStyle: Record<string, string> = {};
      const toStyle: Record<string, string> = {};
      for (const [k, v] of Object.entries(def.from)) fromStyle[k] = substituteVars(v, vars);
      for (const [k, v] of Object.entries(def.to)) toStyle[k] = substituteVars(v, vars);
      const effDur = parseTimeSeconds(substituteVars(def.durationExpr, vars), def.durationSeconds);

      effects.push({
        id: `${sceneId}-${effCounter++}`,
        selector,
        startSeconds,
        durationSeconds: Math.max(0.05, effDur),
        easing: def.easing,
        iterations: 1,
        fill: "both",
        direction: "normal",
        keyframes: [
          { offset: 0, timeSeconds: startSeconds, easing: def.easing, style: fromStyle },
          { offset: 1, timeSeconds: startSeconds + effDur, easing: def.easing, style: toStyle }
        ]
      });
    }

    // stagger "<selector>" by <step> ... at <start> { from {...} to {...} duration: ...; ease: ...; }
    const staggerRe =
      /\bstagger\s+(?:"([^"]+)"|'([^']+)')\s+by\s+([^\s]+)(?:\s+from\s+[a-zA-Z]+)?(?:\s+at\s+([^\s{]+))?\s*\{/g;
    let stMatch: RegExpExecArray | null;
    while ((stMatch = staggerRe.exec(body)) !== null) {
      const selector = (stMatch[1] ?? stMatch[2] ?? "").trim();
      const stepSeconds = parseTimeSeconds(stMatch[3], 0.1);
      const startSeconds = parseTimeSeconds(stMatch[4], 0);
      const stOpen = stMatch.index + stMatch[0].length - 1;
      const stClose = findMatchingBrace(body, stOpen);
      if (stClose === -1) break;
      const stBody = body.slice(stOpen + 1, stClose);
      const def = parseMotionDef("stagger", "", stBody);
      effects.push({
        id: `${sceneId}-stagger-${effCounter++}`,
        selector,
        startSeconds: startSeconds + stepSeconds * 0,
        durationSeconds: Math.max(0.05, def.durationSeconds),
        easing: def.easing,
        iterations: 1,
        fill: "both",
        direction: "normal",
        keyframes: [
          { offset: 0, timeSeconds: startSeconds, easing: def.easing, style: def.from },
          {
            offset: 1,
            timeSeconds: startSeconds + def.durationSeconds,
            easing: def.easing,
            style: def.to
          }
        ]
      });
      staggerRe.lastIndex = stClose + 1;
    }

    scenes.push({
      id: sceneId,
      startSeconds: scenes.reduce((acc, s) => acc + s.durationSeconds, 0),
      durationSeconds: Math.max(0.1, durationSeconds),
      effects
    });
    sceneRe.lastIndex = close + 1;
  }

  // Fallback for standalone bridge `.kine` files (e.g. `animate opacity { 0s: 0; 1.2s: 1 ease(out-cubic); }`)
  if (scenes.length === 0) {
    const standaloneEffects = parseKineToKeyframes(source);
    if (standaloneEffects.length > 0) {
      const maxEnd = Math.max(
        1,
        ...standaloneEffects.map((e) => e.startSeconds + e.durationSeconds)
      );
      scenes.push({
        id: "kine-bridge",
        startSeconds: 0,
        durationSeconds: maxEnd,
        effects: standaloneEffects
      });
    } else {
      diagnostics.push({
        code: "KINE_EMPTY_SOURCE",
        severity: "warning",
        message: "No Kine scene or animate blocks found; emitting a default 2s empty scene."
      });
      scenes.push({ id: "scene-0", startSeconds: 0, durationSeconds: 2, effects: [] });
    }
  }

  return buildHtml6FromKine(project, scenes, diagnostics);
}
