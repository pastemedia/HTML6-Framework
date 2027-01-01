import {
  computeIRHash,
  parseRationalFps,
  parseTimeToFrames,
  validateSceneIR,
  type ActionIR,
  type ActorNodeIR,
  type AssetReferenceIR,
  type AudioBus,
  type AudioClipIR,
  type BackdropIR,
  type BackdropPreset,
  type CameraFraming,
  type CameraIR,
  type CameraMotion,
  type ColorGradePreset,
  type CutoutNodeIR,
  type Diagnostic,
  type DialogueIR,
  type EffectIR,
  type GraphicIR,
  type KeyframeIR,
  type KeyframeProperty,
  type LayerIR,
  type LayerKind,
  type LightIR,
  type LightPreset,
  type LoopMode,
  type InterpolationMode,
  type MatteNodeIR,
  type PhysicsBodyIR,
  type PropNodeIR,
  type QualityProfile,
  type RationalFps,
  type ResolvedStyles,
  type SceneIR,
  type SceneNodeIR,
  type ShotIR,
  type SourceLocation,
  type SubtitleIR,
  type TransformIR,
  type TransitionIR,
  type TransitionType,
  type Vec3,
  type VideoCompositeLayer,
  type VideoFitMode,
  type VideoLayerIR,
  type WeatherType,
  type WorldNodeIR
} from "@omega/html6-ir";
import { defaultComponentRegistry, type ComponentRegistry } from "@omega/html6-components";
import {
  compileUtilitiesCss,
  resolveCascade,
  type ElementMatchNode,
  type UserStyleRule
} from "@omega/html6-utilities";
import { defaultThemeRegistry, type ThemeRegistry } from "@omega/html6-themes";
import { parseCssRules, parseInlineStyle } from "./css-parser.js";
import { parseDomElement, parseHtml6Document, type ParsedDocument, type ParsedElementNode } from "./parser.js";
import { desugarShorthandHtml6 } from "./shorthand.js";
import { expandHtml6Templates, extractGraphicImageUris, sanitizeGraphicMarkup } from "./templates.js";
import { transpileKineIrToHtml6, transpileKineToHtml6 } from "./kine.js";
import { transpileVslToHtml6 } from "./vsl.js";

export interface CompileOptions {
  file?: string;
  css?: string;
  /** Source authoring language (auto-detected from `file` extension `.vsl`, `.kine`, or `kine.ir.json`). */
  language?: "html6" | "vsl" | "kine";
  /** Optional synchronous local resolver for VSL `motion { src: asset("*.kine" | "*.json") }` references. */
  resolveKine?: (src: string) => string | undefined;
  /** Optional synchronous local stylesheet resolver for <link rel="stylesheet" href="..."> */
  resolveStylesheet?: (href: string) => string | undefined;
  /** Optional synchronous local sub-composition resolver for <h6-include src="..."> */
  resolveInclude?: (src: string) => string | undefined;
  /** Optional template variable overrides ({{name}}) taking precedence over <h6-var> / data-h6-vars */
  variables?: Record<string, string>;
  /** Override film transparent alpha-channel rendering */
  transparent?: boolean;
  strict?: boolean;
  offline?: boolean;
  shorthand?: boolean;
  allowUntrustedScripts?: boolean;
  seedOverride?: number;
  registry?: ComponentRegistry;
  themes?: ThemeRegistry;
}

export interface CompileResult {
  ok: boolean;
  ir?: SceneIR;
  diagnostics: Diagnostic[];
  usedClasses: string[];
  compiledCss: string;
}

const COMPILER_VERSION = "0.1.0";

function parseVec3(raw: string | undefined, fallback: Vec3): { value: Vec3; valid: boolean } {
  if (!raw) return { value: fallback, valid: true };
  const parts = raw.trim().split(/\s+/).map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return { value: fallback, valid: false };
  }
  return { value: [parts[0]!, parts[1]!, parts[2]!], valid: true };
}

function parseBool(raw: string | undefined, fallback: boolean): boolean {
  if (raw === undefined) return fallback;
  const v = raw.trim().toLowerCase();
  if (v === "false" || v === "0" || v === "no") return false;
  if (v === "true" || v === "1" || v === "yes" || v === "") return true;
  return fallback;
}

function parseMm(raw: string | undefined, fallback: number): number {
  if (!raw) return fallback;
  const cleaned = raw.trim().replace(/mm$/i, "");
  const n = Number(cleaned);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function splitClasses(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw.trim().split(/\s+/).filter(Boolean);
}

/**
 * Sanitizes overlay/subtitle text by stripping HTML tags and control characters.
 */
export function sanitizeOverlayText(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function isUnsafeAssetUri(uri: string, offline: boolean): string | undefined {
  const trimmed = uri.trim();
  if (!trimmed) return "Asset URI cannot be empty.";
  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) {
    return `Disallowed asset URI scheme in "${trimmed}".`;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    if (offline) {
      return `Remote URL "${trimmed}" is blocked in offline mode. Use an "asset:<id>@<version>" URI or a local relative path.`;
    }
    return undefined;
  }
  if (trimmed.startsWith("asset:")) {
    if (!/^asset:[a-zA-Z0-9._/-]+@[a-zA-Z0-9._-]+$/.test(trimmed)) {
      return `Malformed asset URI "${trimmed}". Expected "asset:<id>@<version>".`;
    }
    return undefined;
  }
  if (trimmed.includes("..") || trimmed.startsWith("/") || trimmed.includes("\\")) {
    return `Unsafe local asset path "${trimmed}". Path traversal and absolute paths are forbidden.`;
  }
  return undefined;
}

function extractTransform(attrs: Record<string, string>, styles: ResolvedStyles, diagnostics: Diagnostic[], loc: SourceLocation): TransformIR {
  const posRaw = attrs.position ?? styles["--h6-position"];
  const rotRaw = attrs.rotation ?? styles["--h6-rotation"];
  const scaleRaw = attrs.scale ?? styles["--h6-scale"];
  const visRaw = attrs.visible ?? styles["--h6-visible"];

  const pos = parseVec3(posRaw, [0, 0, 0]);
  if (!pos.valid) {
    diagnostics.push({ code: "H6_INVALID_VEC3", severity: "error", message: `Invalid position vector "${posRaw}".`, location: loc });
  }
  const rot = parseVec3(rotRaw, [0, 0, 0]);
  if (!rot.valid) {
    diagnostics.push({ code: "H6_INVALID_VEC3", severity: "error", message: `Invalid rotation vector "${rotRaw}".`, location: loc });
  }
  const scale = parseVec3(scaleRaw, [1, 1, 1]);
  if (!scale.valid) {
    diagnostics.push({ code: "H6_INVALID_VEC3", severity: "error", message: `Invalid scale vector "${scaleRaw}".`, location: loc });
  }

  return {
    position: pos.value,
    rotation: rot.value,
    scale: scale.value,
    visible: parseBool(visRaw, true)
  };
}

export function compileDocument(doc: ParsedDocument, options: CompileOptions = {}): CompileResult {
  const strict = options.strict ?? true;
  const offline = options.offline ?? true;
  const registry = options.registry ?? defaultComponentRegistry;
  const themes = options.themes ?? defaultThemeRegistry;
  const diagnostics: Diagnostic[] = [];
  const usedClasses = new Set<string>();

  if (!options.allowUntrustedScripts) {
    for (const script of doc.scripts) {
      const isRuntimeScript = script.src && /(?:^|\/)html6(?:\.min)?\.js$/i.test(script.src);
      if (!isRuntimeScript) {
        diagnostics.push({
          code: "H6_UNTRUSTED_SCRIPT",
          severity: "warning",
          message: `Untrusted <script> element ignored by default (${script.src ?? "inline"}). Pass allowUntrustedScripts only for audited local plugins.`,
          location: script.location
        });
      }
    }
  }

  if (!doc.film) {
    diagnostics.push({
      code: "H6_MISSING_FILM",
      severity: "error",
      message: "No <h6-film> root element found in document.",
      suggestion: 'Wrap scenes inside <h6-film id="film" fps="24" width="1920" height="1080">...</h6-film>.'
    });
    return { ok: false, diagnostics, usedClasses: [], compiledCss: "" };
  }

  // Parse user CSS rules from local <link rel="stylesheet">, <style> blocks, and explicit options.css
  const userRules: UserStyleRule[] = [];
  for (const link of doc.styleLinks) {
    const isBuiltInCss = /(?:^|\/)html6(?:-prefixed)?(?:\.min)?\.css$/i.test(link.href);
    if (/^https?:\/\//i.test(link.href)) {
      if (offline) {
        diagnostics.push({
          code: "H6_UNSAFE_STYLESHEET",
          severity: "error",
          message: `Remote stylesheet "${link.href}" is blocked in offline mode.`,
          location: link.location
        });
      }
      continue;
    }
    if (isBuiltInCss) continue;
    if (options.resolveStylesheet) {
      const cssContent = options.resolveStylesheet(link.href);
      if (cssContent !== undefined) {
        userRules.push(...parseCssRules(cssContent, link.href, 0));
      } else {
        diagnostics.push({
          code: "H6_MISSING_STYLESHEET",
          severity: "warning",
          message: `Referenced local stylesheet "${link.href}" could not be loaded.`,
          location: link.location
        });
      }
    }
  }
  for (const block of doc.styleBlocks) {
    userRules.push(...parseCssRules(block.content, options.file, block.location.line - 1));
  }
  if (options.css) {
    userRules.push(...parseCssRules(options.css, options.file, 0));
  }

  const seenIds = new Set<string>();
  let autoIdCounter = 1;
  const claimId = (explicit: string | undefined, prefix: string, loc: SourceLocation): string => {
    if (!explicit) {
      return `${prefix}_${autoIdCounter++}`;
    }
    if (seenIds.has(explicit)) {
      diagnostics.push({
        code: "H6_DUPLICATE_ID",
        severity: "error",
        message: `Duplicate element id "${explicit}" within film.`,
        location: loc
      });
    } else {
      seenIds.add(explicit);
    }
    return explicit;
  };

  const validateElementAttrs = (el: ParsedElementNode): void => {
    const def = registry.get(el.tag);
    if (!def) {
      diagnostics.push({
        code: "H6_UNKNOWN_COMPONENT",
        severity: strict ? "error" : "warning",
        message: `Unknown element <${el.tag}>. Register plugin components with registerComponent().`,
        location: el.location
      });
      return;
    }
    for (const [attrName, attrDef] of Object.entries(def.attributes)) {
      if (attrDef.required && (el.attrs[attrName] === undefined || el.attrs[attrName] === "")) {
        diagnostics.push({
          code: "H6_MISSING_ATTR",
          severity: "error",
          message: `<${el.tag}> is missing required attribute "${attrName}".`,
          location: el.location
        });
      }
      if (attrDef.type === "enum" && attrDef.values && el.attrs[attrName] !== undefined) {
        if (!attrDef.values.includes(el.attrs[attrName]!)) {
          diagnostics.push({
            code: "H6_INVALID_ENUM",
            severity: "error",
            message: `Invalid value "${el.attrs[attrName]}" for <${el.tag} ${attrName}>. Allowed: ${attrDef.values.join(", ")}.`,
            location: el.location
          });
        }
      }
    }
    if (strict) {
      for (const attrName of Object.keys(el.attrs)) {
        if (!(attrName in def.attributes) && !attrName.startsWith("data-")) {
          diagnostics.push({
            code: "H6_UNKNOWN_ATTR",
            severity: "error",
            message: `Unknown attribute "${attrName}" on <${el.tag}> in strict mode.`,
            location: el.location,
            suggestion: `Allowed attributes: ${Object.keys(def.attributes).join(", ")}`
          });
        }
      }
    }
  };

  const assetRefsMap = new Map<string, AssetReferenceIR>();
  const recordAsset = (uri: string, kind: AssetReferenceIR["kind"], ownerId: string, loc: SourceLocation) => {
    const err = isUnsafeAssetUri(uri, offline);
    if (err) {
      diagnostics.push({ code: "H6_UNSAFE_ASSET_URI", severity: "error", message: err, location: loc });
      return;
    }
    const existing = assetRefsMap.get(uri);
    if (existing) {
      if (!existing.usedBy.includes(ownerId)) existing.usedBy.push(ownerId);
    } else {
      assetRefsMap.set(uri, { uri, kind, usedBy: [ownerId] });
    }
  };

  const filmEl = doc.film;
  validateElementAttrs(filmEl);

  const filmId = claimId(filmEl.attrs.id ?? "film", "film", filmEl.location);
  const filmClasses = splitClasses(filmEl.attrs.class);
  filmClasses.forEach((c) => usedClasses.add(c));

  const filmPreCascade = resolveCascade({
    tag: filmEl.tag,
    id: filmId,
    classes: filmClasses,
    userRules,
    inlineStyle: parseInlineStyle(filmEl.attrs.style),
    location: filmEl.location
  });
  diagnostics.push(...filmPreCascade.diagnostics);

  const themeId = filmEl.attrs.theme ?? filmPreCascade.styles["--h6-theme"] ?? "semiflat";
  const themePack = themes.resolve(themeId);
  if (!themes.get(themeId)) {
    diagnostics.push({
      code: "H6_UNKNOWN_THEME",
      severity: "warning",
      message: `Theme "${themeId}" is not registered; falling back to "${themePack.id}".`,
      location: filmEl.location
    });
  }

  const filmCascade = resolveCascade({
    tag: filmEl.tag,
    id: filmId,
    classes: filmClasses,
    theme: themePack.cssVariables,
    userRules,
    inlineStyle: parseInlineStyle(filmEl.attrs.style),
    location: filmEl.location
  });
  diagnostics.push(...filmCascade.diagnostics);

  let fps: RationalFps = { num: 24, den: 1 };
  try {
    fps = parseRationalFps(filmEl.attrs.fps ?? "24");
  } catch (e) {
    diagnostics.push({
      code: "H6_INVALID_FPS",
      severity: "error",
      message: e instanceof Error ? e.message : String(e),
      location: filmEl.location
    });
  }

  const width = Number(filmEl.attrs.width ?? 1920);
  const height = Number(filmEl.attrs.height ?? 1080);
  if (!Number.isInteger(width) || width < 16 || !Number.isInteger(height) || height < 16) {
    diagnostics.push({
      code: "H6_INVALID_DIMENSIONS",
      severity: "error",
      message: `Invalid film dimensions ${width}x${height}. Must be integers >= 16.`,
      location: filmEl.location
    });
  }

  const seed = options.seedOverride ?? (filmEl.attrs.seed !== undefined ? Number(filmEl.attrs.seed) : 42);
  const quality = (filmEl.attrs.quality ?? filmCascade.styles["--h6-quality"] ?? "auto") as QualityProfile;
  const rawFilmBpm = filmEl.attrs.bpm !== undefined ? Number(filmEl.attrs.bpm) : undefined;
  const filmBpm = rawFilmBpm !== undefined && Number.isFinite(rawFilmBpm) && rawFilmBpm > 0 ? rawFilmBpm : undefined;

  const scenes: SceneNodeIR[] = [];
  const transitions: TransitionIR[] = [];
  const pendingTransitions: Array<{ el: ParsedElementNode; afterSceneIndex: number }> = [];
  let cursorFrame = 0;

  const filmMatchNode: ElementMatchNode = {
    tag: filmEl.tag,
    id: filmId,
    classes: filmClasses,
    attrs: filmEl.attrs
  };

  for (const child of filmEl.children) {
    if (child.tag === "h6-transition") {
      validateElementAttrs(child);
      pendingTransitions.push({ el: child, afterSceneIndex: scenes.length - 1 });
      continue;
    }
    if (child.tag !== "h6-scene") {
      validateElementAttrs(child);
      continue;
    }

    validateElementAttrs(child);
    const sceneId = claimId(child.attrs.id, "scene", child.location);
    const sceneClasses = splitClasses(child.attrs.class);
    sceneClasses.forEach((c) => usedClasses.add(c));
    const sceneCascade = resolveCascade({
      tag: child.tag,
      id: sceneId,
      classes: sceneClasses,
      attrs: child.attrs,
      ancestors: [filmMatchNode],
      inheritedStyles: filmCascade.styles,
      theme: themePack.cssVariables,
      userRules,
      inlineStyle: parseInlineStyle(child.attrs.style),
      location: child.location
    });
    diagnostics.push(...sceneCascade.diagnostics);
    const sceneMatchNode: ElementMatchNode = {
      tag: child.tag,
      id: sceneId,
      classes: sceneClasses,
      attrs: child.attrs
    };
    const sceneAncestors: ElementMatchNode[] = [filmMatchNode, sceneMatchNode];

    const rawSceneBpm = child.attrs.bpm !== undefined ? Number(child.attrs.bpm) : undefined;
    const explicitSceneBpm =
      rawSceneBpm !== undefined && Number.isFinite(rawSceneBpm) && rawSceneBpm > 0 ? rawSceneBpm : undefined;
    const sceneBpm = explicitSceneBpm ?? filmBpm;

    let durationFrames = 0;
    try {
      durationFrames = parseTimeToFrames(child.attrs.duration ?? "0s", fps, sceneBpm);
      if (durationFrames <= 0) {
        diagnostics.push({
          code: "H6_INVALID_DURATION",
          severity: "error",
          message: `Scene "${sceneId}" must have a positive duration (> 0 frames).`,
          location: child.location
        });
        durationFrames = 1;
      }
    } catch (e) {
      diagnostics.push({
        code: "H6_INVALID_DURATION",
        severity: "error",
        message: e instanceof Error ? e.message : String(e),
        location: child.location
      });
      durationFrames = 1;
    }

    const startFrame = cursorFrame;
    const endFrame = startFrame + durationFrames;
    cursorFrame = endFrame;

    const layers: LayerIR[] = [];
    const cameras: CameraIR[] = [];
    const lights: LightIR[] = [];
    const shots: ShotIR[] = [];
    const actions: ActionIR[] = [];
    const keyframes: KeyframeIR[] = [];
    const dialogues: DialogueIR[] = [];
    const audio: AudioClipIR[] = [];
    const effects: EffectIR[] = [];
    const graphics: GraphicIR[] = [];
    const videos: VideoLayerIR[] = [];
    let backdrop: BackdropIR | undefined;
    const subtitles: SubtitleIR[] = [];

    const compileGraphicNode = (
      node: ParsedElementNode,
      graphicId: string,
      cascadeStyles: ResolvedStyles
    ) => {
      const rawGBpm = node.attrs.bpm !== undefined ? Number(node.attrs.bpm) : undefined;
      const gBpm = rawGBpm !== undefined && Number.isFinite(rawGBpm) && rawGBpm > 0 ? rawGBpm : undefined;
      const effectiveBpm = gBpm ?? sceneBpm;
      const gStart = parseSafeFrames(node.attrs.start ?? "0s", fps, diagnostics, node.location, effectiveBpm);
      const gEnd = node.attrs.end
        ? parseSafeFrames(node.attrs.end, fps, diagnostics, node.location, effectiveBpm)
        : durationFrames;
      const props: Record<string, string | number | boolean> = {};
      if (node.attrs.title) props.title = sanitizeOverlayText(node.attrs.title);
      if (node.attrs.subtitle) props.subtitle = sanitizeOverlayText(node.attrs.subtitle);
      if (node.attrs.accent) props.accent = node.attrs.accent.trim();
      if (node.attrs.bg) props.bg = node.attrs.bg.trim();
      if (node.attrs.color) props.color = node.attrs.color.trim();
      if (node.attrs.pose) props.pose = node.attrs.pose.trim();
      if (node.attrs.highlight !== undefined) {
        const hl = Number(node.attrs.highlight);
        if (Number.isFinite(hl)) props.highlight = Math.max(0, Math.trunc(hl));
      }
      if (node.attrs["invert-on-beat"] !== undefined) {
        props.invertOnBeat = parseBool(node.attrs["invert-on-beat"], false);
      }
      if (node.attrs["motion-blur"] !== undefined) {
        const mb = Number(node.attrs["motion-blur"]);
        if (Number.isFinite(mb)) props.motionBlur = Math.max(0, Math.min(1, mb));
      }
      if (node.attrs.split) props.split = node.attrs.split.trim();
      if (node.attrs.stagger !== undefined) props.stagger = Number(node.attrs.stagger);
      if (node.attrs.from !== undefined) props.from = Number(node.attrs.from);
      if (node.attrs.to !== undefined) props.to = Number(node.attrs.to);
      if (node.attrs.unit) props.unit = sanitizeOverlayText(node.attrs.unit);
      if (node.attrs.lang) props.lang = node.attrs.lang.trim();
      if (node.attrs.position) props.position = node.attrs.position.trim();
      if (node.attrs.opacity !== undefined) props.opacity = Number(node.attrs.opacity);
      const fullbleed = parseBool(node.attrs.fullbleed, false);
      const fontFamily = node.attrs["font-family"]?.trim();
      const fontSrc = node.attrs["font-src"]?.trim();
      if (fontSrc && !fontSrc.startsWith("data:")) {
        recordAsset(fontSrc, "font", graphicId, node.location);
      }
      const safeHtml = sanitizeGraphicMarkup(node.innerHtml ?? node.text ?? "", offline);
      const imageAssets = extractGraphicImageUris(safeHtml);
      for (const imgUri of imageAssets) {
        recordAsset(imgUri, "texture", graphicId, node.location);
      }
      const rawPosterize = node.attrs["posterize-fps"] !== undefined ? Number(node.attrs["posterize-fps"]) : undefined;
      const posterizeFps =
        rawPosterize !== undefined && Number.isFinite(rawPosterize) && rawPosterize > 0 ? rawPosterize : undefined;
      graphics.push({
        id: graphicId,
        startFrame: gStart,
        endFrame: Math.max(gStart + 1, gEnd),
        preset: (node.attrs.preset ?? "custom").trim(),
        html: safeHtml,
        ...(fontFamily ? { fontFamily } : {}),
        ...(fontSrc ? { fontSrc } : {}),
        ...(imageAssets.length > 0 ? { imageAssets } : {}),
        ...(posterizeFps !== undefined ? { posterizeFps } : {}),
        ...(fullbleed ? { fullbleed: true } : {}),
        ...(gBpm !== undefined ? { bpm: gBpm } : {}),
        props,
        styles: cascadeStyles,
        location: node.location
      });
    };

    const compileVideoNode = (
      node: ParsedElementNode,
      videoId: string,
      cascadeStyles: ResolvedStyles
    ) => {
      const src = node.attrs.src?.trim() ?? "";
      recordAsset(src, "video", videoId, node.location);
      const vStart = parseSafeFrames(node.attrs.start ?? "0s", fps, diagnostics, node.location, sceneBpm);
      const vEnd = node.attrs.end
        ? parseSafeFrames(node.attrs.end, fps, diagnostics, node.location, sceneBpm)
        : durationFrames;
      const trimFrames = node.attrs["trim-start"]
        ? parseSafeFrames(node.attrs["trim-start"], fps, diagnostics, node.location, sceneBpm)
        : 0;
      const trimStartSeconds = (trimFrames * fps.den) / fps.num;
      const chromaKey = node.attrs["chroma-key"]?.trim();
      videos.push({
        id: videoId,
        src,
        startFrame: vStart,
        endFrame: Math.max(vStart + 1, vEnd),
        trimStartSeconds,
        loop: parseBool(node.attrs.loop, false),
        playbackRate: Math.max(0.05, Number(node.attrs["playback-rate"] ?? 1)),
        layer: ((node.attrs.layer ?? "midground").trim() as VideoCompositeLayer),
        fit: ((node.attrs.fit ?? "contain").trim() as VideoFitMode),
        x: Number(node.attrs.x ?? 0.5),
        y: Number(node.attrs.y ?? 0.5),
        scale: Math.max(0.01, Number(node.attrs.scale ?? 1)),
        opacity: Math.max(0, Math.min(1, Number(node.attrs.opacity ?? 1))),
        alpha: parseBool(node.attrs.alpha, true),
        ...(chromaKey ? { chromaKey } : {}),
        ...(node.attrs["chroma-similarity"] !== undefined ? { chromaSimilarity: Number(node.attrs["chroma-similarity"]) } : {}),
        ...(node.attrs["chroma-smoothness"] !== undefined ? { chromaSmoothness: Number(node.attrs["chroma-smoothness"]) } : {}),
        ...(node.attrs["chroma-spill"] !== undefined ? { chromaSpill: Number(node.attrs["chroma-spill"]) } : {}),
        styles: cascadeStyles,
        location: node.location
      });
    };

    const stageIds = new Set<string>();
    const actorIds = new Set<string>();
    const cameraIds = new Set<string>();
    const lightIds = new Set<string>();

    const parseStageNode = (
      node: ParsedElementNode,
      targetLayer: LayerIR,
      parentAncestors: ElementMatchNode[],
      parentStyles: ResolvedStyles
    ) => {
      validateElementAttrs(node);
      const classes = splitClasses(node.attrs.class);
      classes.forEach((c) => usedClasses.add(c));
      const itemId = claimId(node.attrs.id, node.tag.replace("h6-", ""), node.location);
      const cascade = resolveCascade({
        tag: node.tag,
        id: itemId,
        classes,
        attrs: node.attrs,
        ancestors: parentAncestors,
        inheritedStyles: parentStyles,
        theme: themePack.cssVariables,
        userRules,
        inlineStyle: parseInlineStyle(node.attrs.style),
        location: node.location
      });
      diagnostics.push(...cascade.diagnostics);

      if (node.tag === "h6-world") {
        const transform = extractTransform(node.attrs, cascade.styles, diagnostics, node.location);
        const src = node.attrs.src ?? "";
        recordAsset(src, "model", itemId, node.location);
        const worldItem: WorldNodeIR = {
          kind: "world",
          id: itemId,
          src,
          transform,
          styles: cascade.styles,
          location: node.location
        };
        targetLayer.items.push(worldItem);
        stageIds.add(itemId);
      } else if (node.tag === "h6-prop") {
        const transform = extractTransform(node.attrs, cascade.styles, diagnostics, node.location);
        const src = node.attrs.src ?? "";
        recordAsset(src, "model", itemId, node.location);
        let physics: PhysicsBodyIR | undefined;
        if (node.attrs.physics === "dynamic") {
          const vel = node.attrs.velocity ? parseVec3(node.attrs.velocity, [0, 0, 0]) : undefined;
          physics = {
            mode: "dynamic",
            mass: Math.max(0.01, Number(node.attrs.mass ?? 1)),
            restitution: Math.max(0, Math.min(1, Number(node.attrs.restitution ?? 0.45))),
            linearDamping: 0.02,
            ...(vel?.valid ? { velocity: vel.value } : {}),
            groundY: Number(node.attrs["ground-y"] ?? 0),
            radius: 0.375
          };
        }
        const propItem: PropNodeIR = {
          kind: "prop",
          id: itemId,
          src,
          transform,
          ...(physics ? { physics } : {}),
          styles: cascade.styles,
          location: node.location
        };
        targetLayer.items.push(propItem);
        stageIds.add(itemId);
      } else if (node.tag === "h6-matte") {
        const src = node.attrs.src ?? "";
        recordAsset(src, "matte", itemId, node.location);
        const depth = Number(node.attrs.depth ?? 25);
        const hasExplicitTransform =
          node.attrs.position !== undefined ||
          node.attrs.rotation !== undefined ||
          node.attrs.scale !== undefined ||
          node.attrs.visible !== undefined;
        let matteTransform: TransformIR | undefined;
        if (hasExplicitTransform) {
          const transform = extractTransform(node.attrs, cascade.styles, diagnostics, node.location);
          matteTransform = {
            ...transform,
            position: node.attrs.position !== undefined ? transform.position : [0, 0, -depth]
          };
        }
        const matteItem: MatteNodeIR = {
          kind: "matte",
          id: itemId,
          src,
          depth,
          parallax: Number(node.attrs.parallax ?? 0.3),
          width: Number(node.attrs.width ?? 36),
          height: Number(node.attrs.height ?? 20),
          ...(matteTransform ? { transform: matteTransform } : {}),
          styles: cascade.styles,
          location: node.location
        };
        targetLayer.items.push(matteItem);
        stageIds.add(itemId);
      } else if (node.tag === "h6-cutout") {
        const transform = extractTransform(node.attrs, cascade.styles, diagnostics, node.location);
        const src = node.attrs.src ?? "";
        recordAsset(src, "texture", itemId, node.location);
        const rawPosterize = node.attrs["posterize-fps"] !== undefined ? Number(node.attrs["posterize-fps"]) : undefined;
        const posterizeFps =
          rawPosterize !== undefined && Number.isFinite(rawPosterize) && rawPosterize > 0 ? rawPosterize : undefined;
        const rawBoil = node.attrs.boil !== undefined ? Number(node.attrs.boil) : 0;
        const boil = Number.isFinite(rawBoil) ? Math.max(0, Math.min(1, rawBoil)) : 0;
        const parallax = Number(node.attrs.parallax ?? 0);
        const cutoutItem: CutoutNodeIR = {
          kind: "cutout",
          id: itemId,
          src,
          transform,
          width: Math.max(0.05, Number(node.attrs.width ?? 3)),
          height: Math.max(0.05, Number(node.attrs.height ?? 3)),
          ...(Number.isFinite(parallax) && parallax !== 0 ? { parallax } : {}),
          ...(posterizeFps !== undefined ? { posterizeFps } : {}),
          ...(boil > 0 ? { boil } : {}),
          shadow: parseBool(node.attrs.shadow, true),
          styles: cascade.styles,
          location: node.location
        };
        targetLayer.items.push(cutoutItem);
        stageIds.add(itemId);
      } else if (node.tag === "h6-actor") {
        const transform = extractTransform(node.attrs, cascade.styles, diagnostics, node.location);
        const src = node.attrs.src ?? "";
        recordAsset(src, "actor", itemId, node.location);
        const emotion = node.attrs.emotion ?? cascade.styles["--h6-emotion"];
        const actorItem: ActorNodeIR = {
          kind: "actor",
          id: itemId,
          src,
          transform,
          ...(node.attrs.costume ? { costume: node.attrs.costume } : {}),
          ...(emotion ? { emotion } : {}),
          ...(node.attrs["look-at"] ? { lookAtTarget: node.attrs["look-at"] } : {}),
          styles: cascade.styles,
          location: node.location
        };
        targetLayer.items.push(actorItem);
        stageIds.add(itemId);
        actorIds.add(itemId);
      } else if (node.tag === "h6-subtitle") {
        const pos = (node.attrs.position ?? cascade.styles["--h6-subtitle-position"] ?? "bottom") as SubtitleIR["position"];
        subtitles.push({
          id: itemId,
          ...(node.attrs.track ? { track: node.attrs.track } : {}),
          lang: node.attrs.lang ?? "en",
          position: pos,
          styles: cascade.styles,
          location: node.location
        });
      } else if (node.tag === "h6-effect") {
        const effStart = parseSafeFrames(node.attrs.start ?? "0s", fps, diagnostics, node.location, sceneBpm);
        const effEnd = node.attrs.end
          ? parseSafeFrames(node.attrs.end, fps, diagnostics, node.location, sceneBpm)
          : durationFrames;
        const params: Record<string, string | number | boolean> = {};
        if (node.attrs.text) params.text = sanitizeOverlayText(node.attrs.text);
        if (node.attrs.subtext) params.subtext = sanitizeOverlayText(node.attrs.subtext);
        if (node.attrs.color) params.color = node.attrs.color.trim();
        if (node.attrs.lang) params.lang = node.attrs.lang.trim();
        if (node.attrs.position) params.position = node.attrs.position.trim();
        if (node.attrs["posterize-fps"] !== undefined) {
          const pFps = Number(node.attrs["posterize-fps"]);
          if (Number.isFinite(pFps) && pFps > 0) params.posterizeFps = pFps;
        }
        if (node.attrs.bpm !== undefined) {
          const eBpm = Number(node.attrs.bpm);
          if (Number.isFinite(eBpm) && eBpm > 0) params.bpm = eBpm;
        }
        if (node.attrs.angle !== undefined) {
          const ang = Number(node.attrs.angle);
          if (Number.isFinite(ang)) params.angle = ang;
        }
        effects.push({
          id: itemId,
          type: node.attrs.type ?? "vignette",
          startFrame: effStart,
          endFrame: Math.max(effStart + 1, effEnd),
          intensity: Number(node.attrs.intensity ?? 0.5),
          params,
          styles: cascade.styles,
          location: node.location
        });
      } else if (node.tag === "h6-graphic") {
        compileGraphicNode(node, itemId, cascade.styles);
      } else if (node.tag === "h6-video") {
        compileVideoNode(node, itemId, cascade.styles);
      } else if (node.tag === "h6-backdrop") {
        backdrop = {
          id: itemId,
          preset: ((node.attrs.preset ?? "aurora").trim() as BackdropPreset),
          color: (node.attrs.color ?? "#0b1026").trim(),
          accent: (node.attrs.accent ?? "#6366f1").trim(),
          speed: Number.isFinite(Number(node.attrs.speed ?? 1)) ? Number(node.attrs.speed ?? 1) : 1,
          intensity: Math.max(0, Math.min(2.5, Number(node.attrs.intensity ?? 1))),
          scale: Math.max(0.25, Math.min(4, Number(node.attrs.scale ?? 1))),
          opacity: Math.max(0, Math.min(1, Number(node.attrs.opacity ?? 1))),
          styles: cascade.styles,
          location: node.location
        };
      }
    };

    const ensureImplicitWorldLayer = (): LayerIR => {
      let existing = layers.find((l) => l.kind === "world");
      if (!existing) {
        existing = { id: `${sceneId}_world_layer`, kind: "world", items: [], styles: {} };
        layers.push(existing);
      }
      return existing;
    };

    // Pass 1: layers, stage items, cameras, lights, standalone effects/graphics/videos/subtitles/backdrops
    const timelines: ParsedElementNode[] = [];
    for (const sc of child.children) {
      if (sc.tag === "h6-timeline") {
        validateElementAttrs(sc);
        timelines.push(sc);
        continue;
      }
      if (sc.tag === "h6-layer") {
        validateElementAttrs(sc);
        const layerId = claimId(sc.attrs.id, "layer", sc.location);
        const layerClasses = splitClasses(sc.attrs.class);
        layerClasses.forEach((c) => usedClasses.add(c));
        const layerCascade = resolveCascade({
          tag: sc.tag,
          id: layerId,
          classes: layerClasses,
          attrs: sc.attrs,
          ancestors: sceneAncestors,
          inheritedStyles: sceneCascade.styles,
          theme: themePack.cssVariables,
          userRules,
          inlineStyle: parseInlineStyle(sc.attrs.style),
          location: sc.location
        });
        diagnostics.push(...layerCascade.diagnostics);
        const layer: LayerIR = {
          id: layerId,
          kind: (sc.attrs.kind as LayerKind) ?? "world",
          items: [],
          styles: layerCascade.styles,
          location: sc.location
        };
        const layerAncestors: ElementMatchNode[] = [
          ...sceneAncestors,
          { tag: sc.tag, id: layerId, classes: layerClasses, attrs: sc.attrs }
        ];
        for (const itemEl of sc.children) {
          parseStageNode(itemEl, layer, layerAncestors, layerCascade.styles);
        }
        layers.push(layer);
        continue;
      }
      if (
        sc.tag === "h6-world" ||
        sc.tag === "h6-prop" ||
        sc.tag === "h6-actor" ||
        sc.tag === "h6-matte" ||
        sc.tag === "h6-cutout"
      ) {
        parseStageNode(sc, ensureImplicitWorldLayer(), sceneAncestors, sceneCascade.styles);
        continue;
      }
      if (
        sc.tag === "h6-subtitle" ||
        sc.tag === "h6-effect" ||
        sc.tag === "h6-graphic" ||
        sc.tag === "h6-video" ||
        sc.tag === "h6-backdrop"
      ) {
        parseStageNode(sc, ensureImplicitWorldLayer(), sceneAncestors, sceneCascade.styles);
        continue;
      }
      if (sc.tag === "h6-camera") {
        validateElementAttrs(sc);
        const camId = claimId(sc.attrs.id, "cam", sc.location);
        const camClasses = splitClasses(sc.attrs.class);
        camClasses.forEach((c) => usedClasses.add(c));
        const camCascade = resolveCascade({
          tag: sc.tag,
          id: camId,
          classes: camClasses,
          attrs: sc.attrs,
          ancestors: sceneAncestors,
          inheritedStyles: sceneCascade.styles,
          theme: themePack.cssVariables,
          userRules,
          inlineStyle: parseInlineStyle(sc.attrs.style),
          location: sc.location
        });
        diagnostics.push(...camCascade.diagnostics);
        const pos = sc.attrs.position ? parseVec3(sc.attrs.position, [0, 1.6, 5]) : undefined;
        const lookAt = sc.attrs["look-at"] ? parseVec3(sc.attrs["look-at"], [0, 1.2, 0]) : undefined;
        const focalLengthMm = sc.attrs.lens
          ? parseMm(sc.attrs.lens, 50)
          : parseMm(camCascade.styles["--h6-focal-length"], 50);
        const sensorWidthMm = sc.attrs["sensor-width"]
          ? parseMm(sc.attrs["sensor-width"], 36)
          : parseMm(camCascade.styles["--h6-sensor-width"], 36);
        const framing = (sc.attrs.framing ?? camCascade.styles["--h6-camera-framing"] ?? "medium") as CameraFraming;
        const motion = (camCascade.styles["--h6-camera-motion"] ?? "static") as CameraMotion;

        cameras.push({
          id: camId,
          ...(sc.attrs.target ? { target: sc.attrs.target } : {}),
          ...(sc.attrs["secondary-target"] ? { secondaryTarget: sc.attrs["secondary-target"] } : {}),
          ...(pos?.valid ? { position: pos.value } : {}),
          ...(lookAt?.valid ? { lookAt: lookAt.value } : {}),
          focalLengthMm,
          sensorWidthMm,
          near: Number(sc.attrs.near ?? 0.1),
          far: Number(sc.attrs.far ?? 500),
          framing,
          motion,
          styles: camCascade.styles,
          location: sc.location
        });
        cameraIds.add(camId);
        continue;
      }
      if (sc.tag === "h6-light") {
        validateElementAttrs(sc);
        const lightId = claimId(sc.attrs.id, "light", sc.location);
        const lightClasses = splitClasses(sc.attrs.class);
        lightClasses.forEach((c) => usedClasses.add(c));
        const lightCascade = resolveCascade({
          tag: sc.tag,
          id: lightId,
          classes: lightClasses,
          attrs: sc.attrs,
          ancestors: sceneAncestors,
          inheritedStyles: sceneCascade.styles,
          theme: themePack.cssVariables,
          userRules,
          inlineStyle: parseInlineStyle(sc.attrs.style),
          location: sc.location
        });
        diagnostics.push(...lightCascade.diagnostics);
        const preset = (sc.attrs.type ?? lightCascade.styles["--h6-light-preset"] ?? themePack.lightingDefaults.preset) as LightPreset;
        const pos = sc.attrs.position ? parseVec3(sc.attrs.position, [5, 8, 5]) : undefined;
        lights.push({
          id: lightId,
          preset,
          color: sc.attrs.color ?? lightCascade.styles["--h6-light-color"] ?? themePack.palette.keyLight,
          intensity: Number(sc.attrs.intensity ?? lightCascade.styles["--h6-light-intensity"] ?? 1.1),
          ...(pos?.valid ? { position: pos.value } : {}),
          castShadow: parseBool(sc.attrs.shadow ?? lightCascade.styles["--h6-cast-shadow"], true),
          shadowSoftness: Number(lightCascade.styles["--h6-shadow-softness"] ?? themePack.lightingDefaults.shadowSoftness),
          styles: lightCascade.styles,
          location: sc.location
        });
        lightIds.add(lightId);
        continue;
      }
      validateElementAttrs(sc);
    }

    // Validate camera target references
    for (const cam of cameras) {
      if (cam.target && !stageIds.has(cam.target)) {
        diagnostics.push({
          code: "H6_DANGLING_REF",
          severity: "error",
          message: `Camera "${cam.id}" targets unknown element "${cam.target}" in scene "${sceneId}".`,
          ...(cam.location ? { location: cam.location } : {})
        });
      }
      if (cam.secondaryTarget && !stageIds.has(cam.secondaryTarget)) {
        diagnostics.push({
          code: "H6_DANGLING_REF",
          severity: "error",
          message: `Camera "${cam.id}" secondary-target references unknown element "${cam.secondaryTarget}" in scene "${sceneId}".`,
          ...(cam.location ? { location: cam.location } : {})
        });
      }
    }

    // Pass 2: timeline entries
    for (const tl of timelines) {
      for (const entry of tl.children) {
        validateElementAttrs(entry);
        const classes = splitClasses(entry.attrs.class);
        classes.forEach((c) => usedClasses.add(c));
        const entryId = claimId(entry.attrs.id, entry.tag.replace("h6-", ""), entry.location);
        const cascade = resolveCascade({
          tag: entry.tag,
          id: entryId,
          classes,
          theme: themePack.cssVariables,
          userRules,
          inlineStyle: parseInlineStyle(entry.attrs.style),
          location: entry.location
        });
        diagnostics.push(...cascade.diagnostics);

        if (entry.tag === "h6-shot") {
          const camRef = entry.attrs.camera ?? "";
          if (!cameraIds.has(camRef)) {
            diagnostics.push({
              code: "H6_DANGLING_REF",
              severity: "error",
              message: `Shot "${entryId}" references unknown camera "${camRef}" in scene "${sceneId}".`,
              location: entry.location
            });
          }
          const s = parseSafeFrames(entry.attrs.start ?? "0s", fps, diagnostics, entry.location, sceneBpm);
          const e = parseSafeFrames(entry.attrs.end ?? `${durationFrames}f`, fps, diagnostics, entry.location, sceneBpm);
          if (e <= s) {
            diagnostics.push({
              code: "H6_INVALID_RANGE",
              severity: "error",
              message: `Shot "${entryId}" has invalid half-open range [${s}, ${e}). End must be greater than start.`,
              location: entry.location
            });
          }
          const camDef = cameras.find((c) => c.id === camRef);
          const motion = (entry.attrs.motion ?? cascade.styles["--h6-camera-motion"] ?? camDef?.motion ?? "static") as CameraMotion;
          const framing = cascade.styles["--h6-camera-framing"] as CameraFraming | undefined;
          const focalLengthMm = cascade.styles["--h6-focal-length"] ? parseMm(cascade.styles["--h6-focal-length"], 50) : undefined;
          shots.push({
            id: entryId,
            camera: camRef,
            startFrame: s,
            endFrame: e,
            motion,
            ...(framing ? { framing } : {}),
            ...(focalLengthMm ? { focalLengthMm } : {}),
            priority: Number(entry.attrs.priority ?? 0),
            directorOverride: parseBool(entry.attrs["director-override"], false),
            styles: cascade.styles,
            location: entry.location
          });
        } else if (entry.tag === "h6-action") {
          const targetRef = entry.attrs.target ?? "";
          if (!stageIds.has(targetRef)) {
            diagnostics.push({
              code: "H6_DANGLING_REF",
              severity: "error",
              message: `Action "${entryId}" targets unknown element "${targetRef}" in scene "${sceneId}".`,
              location: entry.location
            });
          }
          const s = parseSafeFrames(entry.attrs.start ?? "0s", fps, diagnostics, entry.location, sceneBpm);
          const e = parseSafeFrames(entry.attrs.end ?? `${durationFrames}f`, fps, diagnostics, entry.location, sceneBpm);
          if (e <= s) {
            diagnostics.push({
              code: "H6_INVALID_RANGE",
              severity: "error",
              message: `Action "${entryId}" has invalid half-open range [${s}, ${e}).`,
              location: entry.location
            });
          }
          const moveTo = entry.attrs["move-to"] ? parseVec3(entry.attrs["move-to"], [0, 0, 0]) : undefined;
          const rotateTo = entry.attrs["rotate-to"] ? parseVec3(entry.attrs["rotate-to"], [0, 0, 0]) : undefined;
          const emotion = entry.attrs.emotion ?? cascade.styles["--h6-emotion"];
          actions.push({
            id: entryId,
            target: targetRef,
            clip: entry.attrs.clip ?? "idle",
            startFrame: s,
            endFrame: e,
            speed: Number(entry.attrs.speed ?? cascade.styles["--h6-anim-speed"] ?? 1),
            loop: (entry.attrs.loop as LoopMode) ?? "repeat",
            blendInFrames: parseSafeFrames(entry.attrs["blend-in"] ?? "0s", fps, diagnostics, entry.location, sceneBpm),
            blendOutFrames: parseSafeFrames(entry.attrs["blend-out"] ?? "0s", fps, diagnostics, entry.location, sceneBpm),
            additive: parseBool(entry.attrs.additive, false),
            priority: Number(entry.attrs.priority ?? 0),
            ...(emotion ? { emotion } : {}),
            ...(entry.attrs["look-at"] ? { lookAtTarget: entry.attrs["look-at"] } : {}),
            ...(moveTo?.valid ? { moveTo: moveTo.value } : {}),
            ...(rotateTo?.valid ? { rotateTo: rotateTo.value } : {}),
            interpolation: (entry.attrs.easing as InterpolationMode) ?? "cubic",
            styles: cascade.styles,
            location: entry.location
          });
        } else if (entry.tag === "h6-keyframe") {
          const targetRef = entry.attrs.target ?? "";
          if (!stageIds.has(targetRef) && !cameraIds.has(targetRef) && !lightIds.has(targetRef)) {
            diagnostics.push({
              code: "H6_DANGLING_REF",
              severity: "error",
              message: `Keyframe "${entryId}" targets unknown element "${targetRef}" in scene "${sceneId}".`,
              location: entry.location
            });
          }
          const prop = (entry.attrs.property ?? "position") as KeyframeProperty;
          const kfFrame = parseSafeFrames(entry.attrs.at ?? "0s", fps, diagnostics, entry.location, sceneBpm);
          const isVecProp = prop === "position" || prop === "rotation" || prop === "scale";
          let kfValue: number | Vec3;
          if (isVecProp) {
            const parsedVec = parseVec3(entry.attrs.value, [0, 0, 0]);
            if (!parsedVec.valid) {
              diagnostics.push({
                code: "H6_INVALID_VEC3",
                severity: "error",
                message: `Keyframe "${entryId}" property "${prop}" expects vec3 value, got "${entry.attrs.value}".`,
                location: entry.location
              });
            }
            kfValue = parsedVec.value;
          } else {
            const num = Number(entry.attrs.value);
            if (!Number.isFinite(num)) {
              diagnostics.push({
                code: "H6_INVALID_NUMBER",
                severity: "error",
                message: `Keyframe "${entryId}" property "${prop}" expects numeric value, got "${entry.attrs.value}".`,
                location: entry.location
              });
            }
            kfValue = Number.isFinite(num) ? num : 0;
          }
          let bezier: readonly [number, number, number, number] | undefined;
          if (entry.attrs.bezier) {
            const bParts = entry.attrs.bezier.trim().split(/[\s,]+/).map(Number);
            if (bParts.length === 4 && bParts.every(Number.isFinite)) {
              bezier = [bParts[0]!, bParts[1]!, bParts[2]!, bParts[3]!];
            } else {
              diagnostics.push({
                code: "H6_INVALID_BEZIER",
                severity: "error",
                message: `Keyframe "${entryId}" bezier expects 4 numbers "x1 y1 x2 y2", got "${entry.attrs.bezier}".`,
                location: entry.location
              });
            }
          }
          keyframes.push({
            id: entryId,
            target: targetRef,
            property: prop,
            frame: kfFrame,
            value: kfValue,
            interpolation: (entry.attrs.easing as InterpolationMode) ?? "cubic",
            ...(bezier ? { bezier } : {}),
            location: entry.location
          });
        } else if (entry.tag === "h6-dialogue") {
          const actorRef = entry.attrs.actor ?? "";
          if (!actorIds.has(actorRef)) {
            diagnostics.push({
              code: "H6_DANGLING_REF",
              severity: "error",
              message: `Dialogue "${entryId}" references unknown actor "${actorRef}" in scene "${sceneId}".`,
              location: entry.location
            });
          }
          const src = entry.attrs.src ?? "";
          recordAsset(src, "audio", entryId, entry.location);
          if (entry.attrs.visemes) {
            recordAsset(entry.attrs.visemes, "visemes", entryId, entry.location);
          }
          const s = parseSafeFrames(entry.attrs.start ?? "0s", fps, diagnostics, entry.location, sceneBpm);
          const defaultDurFrames = Math.max(parseTimeToFrames("3s", fps), Math.min(durationFrames - s, parseTimeToFrames("4s", fps)));
          const e = entry.attrs.end
            ? parseSafeFrames(entry.attrs.end, fps, diagnostics, entry.location, sceneBpm)
            : entry.attrs.duration
              ? s + parseSafeFrames(entry.attrs.duration, fps, diagnostics, entry.location, sceneBpm)
              : Math.min(durationFrames, s + defaultDurFrames);

          dialogues.push({
            id: entryId,
            actor: actorRef,
            startFrame: s,
            endFrame: Math.max(s + 1, e),
            src,
            text: sanitizeOverlayText(entry.text),
            lang: entry.attrs.lang ?? "en",
            ...(entry.attrs.visemes ? { visemesSrc: entry.attrs.visemes } : {}),
            gainDb: Number(entry.attrs.gain ?? 0),
            ...(parseBool(entry.attrs.spatial, false) ? { spatial: true } : {}),
            styles: cascade.styles,
            location: entry.location
          });
        } else if (entry.tag === "h6-music" || entry.tag === "h6-sound") {
          const src = entry.attrs.src ?? "";
          recordAsset(src, "audio", entryId, entry.location);
          const bus: AudioBus = entry.tag === "h6-music" ? "music" : ((entry.attrs.bus as AudioBus) ?? "effects");
          const s = parseSafeFrames(entry.attrs.start ?? "0s", fps, diagnostics, entry.location, sceneBpm);
          const e = entry.attrs.end
            ? parseSafeFrames(entry.attrs.end, fps, diagnostics, entry.location, sceneBpm)
            : durationFrames;
          audio.push({
            id: entryId,
            bus,
            src,
            startFrame: s,
            endFrame: Math.max(s + 1, e),
            gainDb: Number(entry.attrs.gain ?? (bus === "music" ? -8 : -3)),
            fadeInFrames: parseSafeFrames(entry.attrs["fade-in"] ?? (bus === "music" ? "0.5s" : "0s"), fps, diagnostics, entry.location, sceneBpm),
            fadeOutFrames: parseSafeFrames(entry.attrs["fade-out"] ?? (bus === "music" ? "0.5s" : "0s"), fps, diagnostics, entry.location, sceneBpm),
            loop: parseBool(entry.attrs.loop, false),
            pan: Math.max(-1, Math.min(1, Number(entry.attrs.pan ?? 0))),
            ...(parseBool(entry.attrs.spatial, false) ? { spatial: true } : {}),
            ...(entry.attrs.source ? { sourceObjectId: entry.attrs.source } : {}),
            styles: cascade.styles,
            location: entry.location
          });
        } else if (entry.tag === "h6-effect") {
          const s = parseSafeFrames(entry.attrs.start ?? "0s", fps, diagnostics, entry.location, sceneBpm);
          const e = entry.attrs.end
            ? parseSafeFrames(entry.attrs.end, fps, diagnostics, entry.location, sceneBpm)
            : durationFrames;
          const params: Record<string, string | number | boolean> = {};
          if (entry.attrs.text) params.text = sanitizeOverlayText(entry.attrs.text);
          if (entry.attrs.subtext) params.subtext = sanitizeOverlayText(entry.attrs.subtext);
          if (entry.attrs.color) params.color = entry.attrs.color.trim();
          if (entry.attrs.lang) params.lang = entry.attrs.lang.trim();
          if (entry.attrs.position) params.position = entry.attrs.position.trim();
          if (entry.attrs["posterize-fps"] !== undefined) {
            const pFps = Number(entry.attrs["posterize-fps"]);
            if (Number.isFinite(pFps) && pFps > 0) params.posterizeFps = pFps;
          }
          if (entry.attrs.bpm !== undefined) {
            const eBpm = Number(entry.attrs.bpm);
            if (Number.isFinite(eBpm) && eBpm > 0) params.bpm = eBpm;
          }
          if (entry.attrs.angle !== undefined) {
            const ang = Number(entry.attrs.angle);
            if (Number.isFinite(ang)) params.angle = ang;
          }
          effects.push({
            id: entryId,
            type: entry.attrs.type ?? "vignette",
            startFrame: s,
            endFrame: Math.max(s + 1, e),
            intensity: Number(entry.attrs.intensity ?? 0.5),
            params,
            styles: cascade.styles,
            location: entry.location
          });
        } else if (entry.tag === "h6-graphic") {
          compileGraphicNode(entry, entryId, cascade.styles);
        } else if (entry.tag === "h6-video") {
          compileVideoNode(entry, entryId, cascade.styles);
        }
      }
    }

    const weather = (child.attrs.weather ?? sceneCascade.styles["--h6-weather"] ?? filmCascade.styles["--h6-weather"]) as WeatherType | undefined;
    const colorGrade = (child.attrs.grade ?? sceneCascade.styles["--h6-color-grade"] ?? filmCascade.styles["--h6-color-grade"]) as ColorGradePreset | undefined;
    const rawScenePosterize = child.attrs["posterize-fps"] !== undefined ? Number(child.attrs["posterize-fps"]) : undefined;
    const scenePosterizeFps =
      rawScenePosterize !== undefined && Number.isFinite(rawScenePosterize) && rawScenePosterize > 0
        ? rawScenePosterize
        : undefined;

    scenes.push({
      id: sceneId,
      startFrame,
      endFrame,
      durationFrames,
      layers,
      cameras,
      lights,
      timeline: {
        shots,
        actions,
        dialogues,
        audio,
        ...(keyframes.length > 0 ? { keyframes } : {})
      },
      effects,
      ...(graphics.length > 0 ? { graphics } : {}),
      ...(videos.length > 0 ? { videos } : {}),
      ...(backdrop ? { backdrop } : {}),
      subtitles,
      ...(weather && weather !== "clear" ? { weather } : {}),
      ...(colorGrade && colorGrade !== "none" ? { colorGrade } : {}),
      ...(scenePosterizeFps !== undefined ? { posterizeFps: scenePosterizeFps } : {}),
      ...(explicitSceneBpm !== undefined ? { bpm: explicitSceneBpm } : {}),
      styles: sceneCascade.styles,
      location: child.location
    });
  }

  // Resolve transitions between adjacent scenes
  for (const pt of pendingTransitions) {
    const tId = claimId(pt.el.attrs.id, "transition", pt.el.location);
    const fromScene = pt.el.attrs.from ?? scenes[pt.afterSceneIndex]?.id;
    const toScene = pt.el.attrs.to ?? scenes[pt.afterSceneIndex + 1]?.id;
    if (!fromScene || !toScene) {
      diagnostics.push({
        code: "H6_ORPHAN_TRANSITION",
        severity: "error",
        message: `Transition "${tId}" must appear between two <h6-scene> elements or specify valid from/to scene IDs.`,
        location: pt.el.location
      });
      continue;
    }
    const dur = parseSafeFrames(pt.el.attrs.duration ?? "0.5s", fps, diagnostics, pt.el.location, filmBpm);
    transitions.push({
      id: tId,
      fromScene,
      toScene,
      type: (pt.el.attrs.type as TransitionType) ?? "crossfade",
      durationFrames: dur,
      styles: {},
      location: pt.el.location
    });
  }

  if (scenes.length === 0) {
    diagnostics.push({
      code: "H6_NO_SCENES",
      severity: "error",
      message: `Film "${filmId}" contains no <h6-scene> elements.`,
      location: filmEl.location
    });
  }

  const compiledCss = compileUtilitiesCss({ usedClasses, minify: true });
  const hasErrors = diagnostics.some((d) => d.severity === "error");
  if (hasErrors) {
    return {
      ok: false,
      diagnostics,
      usedClasses: Array.from(usedClasses).sort(),
      compiledCss
    };
  }

  const transparent = options.transparent ?? parseBool(filmEl.attrs.transparent, false);
  const scroll = parseBool(filmEl.attrs.scroll, false);
  const varsObj = options.variables && Object.keys(options.variables).length > 0 ? options.variables : undefined;

  const ir: SceneIR = {
    irVersion: "0.1.0",
    film: {
      id: filmId,
      fps,
      width,
      height,
      seed,
      theme: themePack.id,
      quality,
      totalFrames: cursorFrame,
      ...(transparent ? { transparent: true } : {}),
      ...(scroll ? { scroll: true } : {}),
      ...(filmBpm !== undefined ? { bpm: filmBpm } : {}),
      ...(varsObj ? { variables: varsObj } : {}),
      styles: filmCascade.styles,
      location: filmEl.location
    },
    scenes,
    transitions,
    assets: Array.from(assetRefsMap.values()).sort((a, b) => a.uri.localeCompare(b.uri)),
    metadata: {
      compilerVersion: COMPILER_VERSION
    }
  };
  ir.metadata.irHash = computeIRHash(ir);

  const schemaCheck = validateSceneIR(ir);
  if (!schemaCheck.valid) {
    diagnostics.push(...schemaCheck.diagnostics);
    return {
      ok: false,
      diagnostics,
      usedClasses: Array.from(usedClasses).sort(),
      compiledCss
    };
  }

  return {
    ok: true,
    ir,
    diagnostics,
    usedClasses: Array.from(usedClasses).sort(),
    compiledCss
  };
}

function parseSafeFrames(
  raw: string,
  fps: RationalFps,
  diagnostics: Diagnostic[],
  loc: SourceLocation,
  bpm?: number
): number {
  try {
    return parseTimeToFrames(raw, fps, bpm);
  } catch (e) {
    diagnostics.push({
      code: "H6_INVALID_TIME",
      severity: "error",
      message: e instanceof Error ? e.message : String(e),
      location: loc
    });
    return 0;
  }
}

export function compileHtml6(input: string | Element, options: CompileOptions = {}): CompileResult {
  if (typeof input === "string") {
    let rawSource = input;
    const preDiagnostics: Diagnostic[] = [];
    const fileLower = options.file?.toLowerCase() ?? "";
    const lang =
      options.language ??
      (fileLower.endsWith(".vsl")
        ? "vsl"
        : fileLower.endsWith(".kine") || fileLower.endsWith("kine.ir.json") || fileLower.endsWith(".kine.ir.json")
          ? "kine"
          : "html6");

    if (lang === "vsl") {
      const transpiled = transpileVslToHtml6(input, {
        ...(options.file ? { file: options.file } : {}),
        ...(options.resolveKine ? { resolveKine: options.resolveKine } : {})
      });
      preDiagnostics.push(...transpiled.diagnostics);
      if (!transpiled.ok) {
        return { ok: false, diagnostics: preDiagnostics, usedClasses: [], compiledCss: "" };
      }
      rawSource = transpiled.html;
    } else if (lang === "kine") {
      const transpiled = input.trim().startsWith("{")
        ? transpileKineIrToHtml6(input, options.file ? { file: options.file } : {})
        : transpileKineToHtml6(input, options.file ? { file: options.file } : {});
      preDiagnostics.push(...transpiled.diagnostics);
      if (!transpiled.ok) {
        return { ok: false, diagnostics: preDiagnostics, usedClasses: [], compiledCss: "" };
      }
      rawSource = transpiled.html;
    }

    const expanded = expandHtml6Templates(rawSource, {
      ...(options.variables ? { variables: options.variables } : {}),
      ...(options.resolveInclude ? { resolveInclude: options.resolveInclude } : {}),
      offline: options.offline ?? true,
      ...(options.file ? { file: options.file } : {})
    });
    const source = options.shorthand ? desugarShorthandHtml6(expanded.html) : expanded.html;
    const doc = parseHtml6Document(source, options.file);
    const res = compileDocument(doc, {
      ...options,
      ...(Object.keys(expanded.variables).length > 0 ? { variables: expanded.variables } : {})
    });
    const mergedDiagnostics = [...preDiagnostics, ...expanded.diagnostics, ...res.diagnostics];
    const hasTemplateErr = expanded.diagnostics.some((d) => d.severity === "error");
    return {
      ...res,
      ok: res.ok && !hasTemplateErr,
      diagnostics: mergedDiagnostics
    };
  }
  const doc = parseDomElement(input);
  return compileDocument(doc, options);
}

export function validateHtml6(input: string | Element, options: CompileOptions = {}): { ok: boolean; diagnostics: Diagnostic[] } {
  const result = compileHtml6(input, options);
  return { ok: result.ok, diagnostics: result.diagnostics };
}
