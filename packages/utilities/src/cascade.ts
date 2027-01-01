import type { Diagnostic, ResolvedStyles, SourceLocation } from "@omega/html6-ir";
import { lookupUtility } from "./utilities.js";

export interface UserStyleRule {
  selector: string;
  declarations: Record<string, string>;
  sourceOrder: number;
  location?: SourceLocation;
}

export interface ElementMatchNode {
  tag: string;
  id?: string;
  classes: string[];
  attrs?: Record<string, string>;
}

export interface CascadeInput {
  tag: string;
  id?: string;
  classes: string[];
  attrs?: Record<string, string>;
  /** Ancestor chain from outermost (<h6-film>) to immediate parent for descendant/child selectors. */
  ancestors?: ElementMatchNode[];
  /** Inherited --h6-* custom properties from parent elements (standard CSS custom property inheritance). */
  inheritedStyles?: ResolvedStyles;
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
  "--h6-opacity": /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/,
  "--h6-aperture": /^\d+(?:\.\d+)?$/,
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

/** Properties that naturally inherit down the scene tree (theme, quality, fog, grading, guides). */
const INHERITABLE_PROPERTIES = new Set<string>([
  "--h6-theme",
  "--h6-material-profile",
  "--h6-quality",
  "--h6-render-scale",
  "--h6-fog-density",
  "--h6-weather",
  "--h6-color-grade",
  "--h6-guides",
  "--h6-shadow-softness",
  "--h6-exposure"
]);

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

/**
 * Matches a single compound selector (e.g. `h6-actor#hero.emotion-happy[data-role="lead"]`)
 * against an element and returns its specificity score `(ids * 10000 + classes/attrs * 100 + tag)`,
 * or -1 if it does not match.
 */
function matchCompoundSelector(compound: string, el: ElementMatchNode): number {
  const trimmed = compound.trim();
  if (!trimmed) return -1;
  if (trimmed === "*") return 0;

  let rest = trimmed;
  let specificity = 0;

  // Attribute selectors [attr] or [attr="val"]
  const attrRe = /\[([a-zA-Z0-9_-]+)(?:=["']?([^"'\]]*)["']?)?\]/g;
  let attrMatch: RegExpExecArray | null;
  while ((attrMatch = attrRe.exec(trimmed)) !== null) {
    const attrName = attrMatch[1]!.toLowerCase();
    const expectedVal = attrMatch[2];
    const actualVal = el.attrs?.[attrName];
    if (actualVal === undefined) return -1;
    if (expectedVal !== undefined && actualVal !== expectedVal) return -1;
    specificity += 100;
  }
  rest = rest.replace(attrRe, "");

  // Extract #id, .class, and leading tag tokens
  const tokenRe = /(#[a-zA-Z0-9_-]+|\.[a-zA-Z0-9_-]+|[a-zA-Z][a-zA-Z0-9-]*)/g;
  const classSet = new Set(el.classes);
  let matchedAny = specificity > 0;
  let tok: RegExpExecArray | null;

  while ((tok = tokenRe.exec(rest)) !== null) {
    const part = tok[1]!;
    matchedAny = true;
    if (part.startsWith("#")) {
      if (el.id !== part.slice(1)) return -1;
      specificity += 10000;
    } else if (part.startsWith(".")) {
      if (!classSet.has(part.slice(1))) return -1;
      specificity += 100;
    } else {
      if (el.tag.toLowerCase() !== part.toLowerCase()) return -1;
      specificity += 1;
    }
  }

  return matchedAny ? specificity : -1;
}

/**
 * Matches a full CSS selector supporting descendant (`A B`) and direct child (`A > B`)
 * combinators against the element and its ancestor chain.
 */
function matchSelector(selector: string, el: ElementMatchNode, ancestors: readonly ElementMatchNode[]): number {
  const normalized = selector.trim().replace(/\s*>\s*/g, " > ");
  if (!normalized) return -1;
  const tokens = normalized.split(/\s+/);

  // Build steps from right to left: { compound, combinatorToRight: " " | ">" | null }
  const parts: Array<{ compound: string; childOnly: boolean }> = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t === ">") continue;
    const prevWasChild = i > 0 && tokens[i - 1] === ">";
    parts.push({ compound: t, childOnly: prevWasChild });
  }
  if (parts.length === 0) return -1;

  // Rightmost compound must match target element itself
  const last = parts[parts.length - 1]!;
  let totalSpec = matchCompoundSelector(last.compound, el);
  if (totalSpec < 0) return -1;

  let ancIdx = ancestors.length - 1;
  let requireDirectChild = last.childOnly;

  for (let p = parts.length - 2; p >= 0; p--) {
    const part = parts[p]!;
    if (requireDirectChild) {
      if (ancIdx < 0) return -1;
      const spec = matchCompoundSelector(part.compound, ancestors[ancIdx]!);
      if (spec < 0) return -1;
      totalSpec += spec;
      ancIdx--;
    } else {
      let found = false;
      while (ancIdx >= 0) {
        const spec = matchCompoundSelector(part.compound, ancestors[ancIdx]!);
        ancIdx--;
        if (spec >= 0) {
          totalSpec += spec;
          found = true;
          break;
        }
      }
      if (!found) return -1;
    }
    requireDirectChild = part.childOnly;
  }

  return totalSpec;
}

/**
 * Resolves HTML6 scene properties following Spec §5 strict precedence:
 *   0. inherited --h6-* custom properties from parent elements
 *   1. defaults
 *   2. theme
 *   3. component preset
 *   4. utilities (resolved by documented stylesheet order, NOT HTML class order)
 *   5. user stylesheet (full compound/descendant/child/attribute specificity then sourceOrder) + inline style
 *   6. explicit timeline animation
 */
export function resolveCascade(input: CascadeInput): CascadeResult {
  const styles: ResolvedStyles = {};
  const diagnostics: Diagnostic[] = [];
  const usedUtilities: string[] = [];

  const applyRecord = (rec?: Record<string, string> | ResolvedStyles, loc?: SourceLocation, onlyInheritable = false) => {
    if (!rec) return;
    for (const [k, v] of Object.entries(rec)) {
      if (!k.startsWith("--h6-") || typeof v !== "string") continue;
      if (onlyInheritable && !INHERITABLE_PROPERTIES.has(k)) continue;
      const err = validateStyleDeclaration(k, v, loc ?? input.location);
      if (err) {
        diagnostics.push(err);
      } else {
        styles[k as `--h6-${string}`] = v.trim();
      }
    }
  };

  // 0. Inherited --h6-* properties from parent elements
  applyRecord(input.inheritedStyles, undefined, true);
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
  const elNode: ElementMatchNode = {
    tag: input.tag,
    ...(input.id ? { id: input.id } : {}),
    classes: input.classes,
    ...(input.attrs ? { attrs: input.attrs } : {})
  };
  const ancestors = input.ancestors ?? [];

  const matchingRules = (input.userRules ?? [])
    .map((rule) => ({
      rule,
      specificity: matchSelector(rule.selector, elNode, ancestors)
    }))
    .filter((r) => r.specificity >= 0)
    .sort((a, b) => a.specificity - b.specificity || a.rule.sourceOrder - b.rule.sourceOrder);

  for (const { rule } of matchingRules) {
    applyRecord(rule.declarations, rule.location);
  }

  // 5b. Inline style attribute on element
  applyRecord(input.inlineStyle);

  // 6. Explicit timeline overrides (highest precedence)
  applyRecord(input.timelineOverrides);

  return { styles, usedUtilities, diagnostics };
}
