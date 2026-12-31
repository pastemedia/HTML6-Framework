import type { Diagnostic, ResolvedStyles, SourceLocation } from "@omega/html6-ir";
import { lookupUtility } from "./utilities.js";

export interface UserStyleRule {
  selector: string;
  declarations: Record<string, string>;
  sourceOrder: number;
  location?: SourceLocation;
}

export interface CascadeInput {
  tag: string;
  id?: string;
  classes: string[];
  defaults?: ResolvedStyles;
  theme?: ResolvedStyles;
  componentPreset?: ResolvedStyles;
  userRules?: UserStyleRule[];
  inlineStyle?: Record<string, string>;
  timelineOverrides?: ResolvedStyles;
  location?: SourceLocation;
}

export interface CascadeResult {
  styles: ResolvedStyles;
  usedUtilities: string[];
  diagnostics: Diagnostic[];
}

const FORBIDDEN_EXPR_RE = /\b(calc|var|env|expression|url|javascript)\s*\(/i;

const UNIT_VALIDATORS: Record<string, RegExp> = {
  "--h6-focal-length": /^\d+(?:\.\d+)?mm$/i,
  "--h6-sensor-width": /^\d+(?:\.\d+)?mm$/i,
  "--h6-position": /^-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?$/,
  "--h6-rotation": /^-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?$/,
  "--h6-scale": /^\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?$/,
  "--h6-render-scale": /^(?:0?\.\d+|1(?:\.0+)?|2(?:\.0+)?)$/,
  "--h6-shadow-softness": /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/,
  "--h6-light-intensity": /^\d+(?:\.\d+)?$/,
  "--h6-exposure": /^\d+(?:\.\d+)?$/,
  "--h6-fog-density": /^\d+(?:\.\d+)?$/,
  "--h6-anim-speed": /^\d+(?:\.\d+)?$/,
  "--h6-roughness": /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/,
  "--h6-metalness": /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/,
  "--h6-post-bloom": /^\d+(?:\.\d+)?$/,
  "--h6-post-vignette": /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/,
  "--h6-post-grain": /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/,
  "--h6-light-color": /^#[0-9a-fA-F]{3,8}$/,
  "--h6-visible": /^(?:true|false)$/,
  "--h6-cast-shadow": /^(?:true|false)$/
};

export function validateStyleDeclaration(
  prop: string,
  rawValue: string,
  location?: SourceLocation
): Diagnostic | undefined {
  const value = rawValue.trim();
  if (FORBIDDEN_EXPR_RE.test(value)) {
    return {
      code: "H6_CSS_FORBIDDEN_EXPR",
      severity: "error",
      message: `Disallowed CSS expression in "${prop}: ${value}". Arbitrary CSS expressions are not permitted.`,
      ...(location ? { location } : {})
    };
  }
  const validator = UNIT_VALIDATORS[prop];
  if (validator && !validator.test(value)) {
    return {
      code: "H6_CSS_INVALID_UNIT",
      severity: "error",
      message: `Invalid value or unit for "${prop}": "${value}".`,
      ...(location ? { location } : {})
    };
  }
  return undefined;
}

function selectorSpecificity(selector: string, tag: string, id: string | undefined, classes: Set<string>): number {
  const s = selector.trim();
  if (!s) return -1;
  if (s.startsWith("#")) {
    return id && s.slice(1) === id ? 100 : -1;
  }
  if (s.startsWith(".")) {
    return classes.has(s.slice(1)) ? 10 : -1;
  }
  if (s.includes("#")) {
    const [t, ident] = s.split("#");
    return t === tag && id === ident ? 101 : -1;
  }
  if (s.includes(".")) {
    const [t, cls] = s.split(".");
    return t === tag && cls !== undefined && classes.has(cls) ? 11 : -1;
  }
  if (s.toLowerCase() === tag.toLowerCase()) {
    return 1;
  }
  return -1;
}

/**
 * Resolves HTML6 scene properties following Spec §5 strict precedence:
 *   1. defaults
 *   2. theme
 *   3. component preset
 *   4. utilities (resolved by documented stylesheet order, NOT HTML class order)
 *   5. user stylesheet (specificity then sourceOrder) + inline style
 *   6. explicit timeline animation
 */
export function resolveCascade(input: CascadeInput): CascadeResult {
  const styles: ResolvedStyles = {};
  const diagnostics: Diagnostic[] = [];
  const usedUtilities: string[] = [];

  const applyRecord = (rec?: Record<string, string> | ResolvedStyles, loc?: SourceLocation) => {
    if (!rec) return;
    for (const [k, v] of Object.entries(rec)) {
      if (!k.startsWith("--h6-") || typeof v !== "string") continue;
      const err = validateStyleDeclaration(k, v, loc ?? input.location);
      if (err) {
        diagnostics.push(err);
      } else {
        styles[k as `--h6-${string}`] = v.trim();
      }
    }
  };

  // 1. Defaults
  applyRecord(input.defaults);
  // 2. Theme
  applyRecord(input.theme);
  // 3. Component preset
  applyRecord(input.componentPreset);

  // 4. Utilities sorted strictly by documented stylesheet order (NOT HTML class attribute order)
  const matchedUtilities = input.classes
    .map((cls) => ({ cls, def: lookupUtility(cls) }))
    .filter((entry): entry is { cls: string; def: NonNullable<typeof entry.def> } => entry.def !== undefined)
    .sort((a, b) => a.def.order - b.def.order);

  for (const { cls, def } of matchedUtilities) {
    usedUtilities.push(cls);
    applyRecord(def.declarations);
  }

  // 5. User stylesheet rules sorted by (specificity ASC, sourceOrder ASC)
  const classSet = new Set(input.classes);
  const matchingRules = (input.userRules ?? [])
    .map((rule) => ({
      rule,
      specificity: selectorSpecificity(rule.selector, input.tag, input.id, classSet)
    }))
    .filter((r) => r.specificity >= 0)
    .sort((a, b) => a.specificity - b.specificity || a.rule.sourceOrder - b.rule.sourceOrder);

  for (const { rule } of matchingRules) {
    applyRecord(rule.declarations, rule.location);
  }

  // 5b. Inline style attribute on element (user layer highest specificity)
  applyRecord(input.inlineStyle);

  // 6. Explicit timeline overrides (highest precedence)
  applyRecord(input.timelineOverrides);

  return { styles, usedUtilities, diagnostics };
}
