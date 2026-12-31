import { BUILTIN_UTILITIES, lookupUtility, type UtilityDefinition } from "./utilities.js";

export interface CssCompileOptions {
  /** Emit only utilities in this set for production tree-shaking. Omit to emit all built-ins. */
  usedClasses?: Iterable<string>;
  /** Optional class prefix (e.g. "h6-") to avoid collisions with Bootstrap. */
  prefix?: string;
  /** Minify output CSS. */
  minify?: boolean;
  /** Include base overlay and reset rules. */
  includeReset?: boolean;
}

const BASE_RESET_CSS = `
h6-film {
  display: block;
  position: relative;
  width: 100%;
  aspect-ratio: 16 / 9;
  background: #0b0e14;
  overflow: hidden;
  font-family: "Noto Sans", "Noto Sans Meetei Mayek", "Noto Sans Bengali", "Noto Sans Devanagari", system-ui, sans-serif;
}
h6-scene, h6-layer, h6-world, h6-prop, h6-actor, h6-camera, h6-light, h6-timeline, h6-shot, h6-action, h6-dialogue, h6-music, h6-sound, h6-transition, h6-effect {
  display: none;
}
h6-subtitle {
  display: block;
  position: absolute;
  left: 6%;
  right: 6%;
  bottom: 5%;
  text-align: center;
  pointer-events: none;
  z-index: 20;
  color: #ffffff;
  font-size: clamp(14px, 2.2vw, 30px);
  line-height: 1.35;
  text-shadow: 0 2px 8px rgba(0, 0, 0, 0.85);
}
`.trim();

function formatUtilityRule(u: UtilityDefinition, prefix: string): string {
  const decls = Object.entries(u.declarations)
    .map(([k, v]) => `${k}: ${v};`)
    .join(" ");
  return `.${prefix}${u.className} { ${decls} }`;
}

export function compileUtilitiesCss(options: CssCompileOptions = {}): string {
  const prefix = options.prefix ?? "";
  const includeReset = options.includeReset ?? true;

  let selected: UtilityDefinition[];
  if (options.usedClasses) {
    const seen = new Set<string>();
    selected = [];
    for (const cls of options.usedClasses) {
      const def = lookupUtility(cls);
      if (def && !seen.has(def.className)) {
        seen.add(def.className);
        selected.push(def);
      }
    }
    selected.sort((a, b) => a.order - b.order);
  } else {
    selected = [...BUILTIN_UTILITIES];
  }

  const utilityRules = selected.map((u) => formatUtilityRule(u, prefix)).join("\n  ");

  const full = [
    "@layer h6-reset, h6-theme, h6-components, h6-utilities, user;",
    includeReset ? `@layer h6-reset {\n${BASE_RESET_CSS}\n}` : "",
    `@layer h6-utilities {\n  ${utilityRules}\n}`
  ]
    .filter(Boolean)
    .join("\n");

  if (!options.minify) {
    return full + "\n";
  }

  return full
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{}:;,])\s*/g, "$1")
    .replace(/;}/g, "}")
    .trim();
}
