import type { Diagnostic } from "@omega/html6-ir";

export interface TemplateExpandOptions {
  /** Caller-supplied variable overrides (take precedence over <h6-var> / data-h6-vars defaults). */
  variables?: Record<string, string>;
  /** Optional local resolver for <h6-include src="compositions/beat.html"> sub-compositions. */
  resolveInclude?: (src: string) => string | undefined;
  /** Enforce offline mode (blocks http(s):// includes). Defaults to true. */
  offline?: boolean;
  /** Source file path for diagnostics. */
  file?: string;
}

export interface TemplateExpandResult {
  html: string;
  variables: Record<string, string>;
  includedFiles: string[];
  diagnostics: Diagnostic[];
}

const RUNTIME_PLACEHOLDERS = new Set(["count", "progress", "percent", "time", "frame"]);

function escapeAttrAndText(val: string): string {
  return val.replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function parseAttributesFromTag(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z_][a-zA-Z0-9_:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(attrText)) !== null) {
    attrs[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? "";
  }
  return attrs;
}

function substituteVars(
  source: string,
  vars: Record<string, string>,
  diagnostics: Diagnostic[],
  file?: string
): string {
  return source.replace(/\{\{\s*([a-zA-Z_][a-zA-Z0-9_-]*)\s*\}\}/g, (match, name: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, name)) {
      return escapeAttrAndText(vars[name]!);
    }
    if (RUNTIME_PLACEHOLDERS.has(name)) {
      return match; // preserved for frame-accurate <h6-graphic> runtime evaluation
    }
    diagnostics.push({
      code: "H6_UNDEFINED_VAR",
      severity: "warning",
      message: `Template variable "{{${name}}}" is not defined via <h6-var>, data-h6-vars, or --var.`,
      ...(file ? { location: { file, line: 1, column: 1 } } : {})
    });
    return match;
  });
}

/**
 * HyperFrames-inspired template variable & composable sub-composition expander:
 * 1. Collects defaults from <h6-var name="..." value="..."> and data-h6-vars JSON.
 * 2. Recursively expands <h6-include src="..."> with strict offline, traversal, and cycle guards.
 * 3. Substitutes {{var}} tokens deterministically before HTML5/CSS compilation.
 */
export function expandHtml6Templates(
  source: string,
  options: TemplateExpandOptions = {}
): TemplateExpandResult {
  const offline = options.offline ?? true;
  const diagnostics: Diagnostic[] = [];
  const includedFiles: string[] = [];
  const declaredVars: Record<string, string> = {};

  // 1a. Extract optional data-h6-vars='{"year":"2027"}' from <h6-film ...>
  const dataVarsMatch = source.match(/<h6-film\b[^>]*\bdata-h6-vars\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
  if (dataVarsMatch) {
    const rawJson = (dataVarsMatch[1] ?? dataVarsMatch[2] ?? "").replace(/&quot;/g, '"');
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string" || typeof v === "number" || typeof v === "boolean") {
          declaredVars[k] = String(v);
        }
      }
    } catch {
      diagnostics.push({
        code: "H6_INVALID_VAR_JSON",
        severity: "error",
        message: `Invalid JSON in data-h6-vars attribute on <h6-film>.`,
        ...(options.file ? { location: { file: options.file, line: 1, column: 1 } } : {})
      });
    }
  }

  // 1b. Extract and strip <h6-var name="..." value="..."> declarations
  let working = source.replace(
    /<h6-var\b([^>]*?)(?:\/>|>\s*<\/h6-var>)/gi,
    (_full, attrText: string) => {
      const attrs = parseAttributesFromTag(attrText);
      const name = attrs.name?.trim();
      if (name) {
        declaredVars[name] = attrs.value ?? "";
      }
      return "";
    }
  );

  // Merge caller overrides on top of document defaults
  const mergedVars: Record<string, string> = {
    ...declaredVars,
    ...(options.variables ?? {})
  };

  // 2. Recursively expand <h6-include src="..." var-foo="bar">
  const expandIncludes = (html: string, stack: string[], localVars: Record<string, string>): string => {
    const includeRe = /<h6-include\b([^>]*?)(?:\/>|>\s*<\/h6-include>)/gi;
    return html.replace(includeRe, (_full, attrText: string) => {
      const attrs = parseAttributesFromTag(attrText);
      const rawSrc = attrs.src?.trim() ?? "";
      const src = substituteVars(rawSrc, localVars, diagnostics, options.file);
      if (!src) {
        diagnostics.push({
          code: "H6_INVALID_INCLUDE",
          severity: "error",
          message: `<h6-include> is missing a required "src" attribute.`,
          ...(options.file ? { location: { file: options.file, line: 1, column: 1 } } : {})
        });
        return "";
      }
      if (/^https?:\/\//i.test(src)) {
        if (offline) {
          diagnostics.push({
            code: "H6_UNSAFE_INCLUDE",
            severity: "error",
            message: `Remote <h6-include src="${src}"> is blocked in offline mode.`,
            ...(options.file ? { location: { file: options.file, line: 1, column: 1 } } : {})
          });
          return "";
        }
      }
      if (src.includes("..") || src.startsWith("/") || /^[a-zA-Z]:/.test(src)) {
        diagnostics.push({
          code: "H6_UNSAFE_INCLUDE",
          severity: "error",
          message: `Unsafe path traversal in <h6-include src="${src}">.`,
          ...(options.file ? { location: { file: options.file, line: 1, column: 1 } } : {})
        });
        return "";
      }
      if (stack.includes(src) || stack.length >= 8) {
        diagnostics.push({
          code: "H6_INCLUDE_CYCLE",
          severity: "error",
          message: `Circular or excessively deep <h6-include> detected for "${src}".`,
          ...(options.file ? { location: { file: options.file, line: 1, column: 1 } } : {})
        });
        return "";
      }
      if (!options.resolveInclude) {
        diagnostics.push({
          code: "H6_MISSING_INCLUDE",
          severity: "error",
          message: `Cannot resolve <h6-include src="${src}"> without a resolveInclude provider.`,
          ...(options.file ? { location: { file: options.file, line: 1, column: 1 } } : {})
        });
        return "";
      }
      const fragment = options.resolveInclude(src);
      if (fragment === undefined) {
        diagnostics.push({
          code: "H6_MISSING_INCLUDE",
          severity: "error",
          message: `Sub-composition "${src}" not found.`,
          ...(options.file ? { location: { file: options.file, line: 1, column: 1 } } : {})
        });
        return "";
      }
      includedFiles.push(src);

      // Per-include var-* attribute overrides (e.g. var-title="2027")
      const scopedVars: Record<string, string> = { ...localVars };
      for (const [k, v] of Object.entries(attrs)) {
        if (k.startsWith("var-") && k.length > 4) {
          scopedVars[k.slice(4)] = substituteVars(v, localVars, diagnostics, options.file);
        }
      }

      const expandedFragment = expandIncludes(fragment, [...stack, src], scopedVars);
      return substituteVars(expandedFragment, scopedVars, diagnostics, options.file);
    });
  };

  working = expandIncludes(working, [], mergedVars);
  working = substituteVars(working, mergedVars, diagnostics, options.file);

  return {
    html: working,
    variables: mergedVars,
    includedFiles,
    diagnostics
  };
}

/**
 * Sanitizes declarative CSS inside <h6-graphic> <style> blocks or css attributes.
 * Supports @keyframes and embedded base64 @font-face data URIs while blocking
 * @import, expression(), behavior:, javascript:, and remote http(s):// URLs in offline mode.
 */
export function sanitizeGraphicCss(rawCss: string, offline = true): string {
  let css = rawCss;
  css = css.replace(/@import\b[^;]*;?/gi, "");
  css = css.replace(/expression\s*\([^)]*\)/gi, "none");
  css = css.replace(/behavior\s*:[^;]*;?/gi, "");
  css = css.replace(/javascript\s*:/gi, "blocked:");
  if (offline) {
    css = css.replace(/url\(\s*['"]?\s*https?:\/\/[^)]+\)/gi, "none");
  }
  return css.trim();
}

/**
 * Sanitizes declarative HTML/CSS/SVG motion-graphics markup inside <h6-graphic>.
 * Preserves sanitized <style> blocks (for @keyframes and base64 @font-face) while
 * stripping scripts, frames, embedded plugins, inline event handlers, javascript: URLs,
 * and remote http(s):// URLs in offline mode.
 */
export function sanitizeGraphicMarkup(rawHtml: string, offline = true): string {
  let out = rawHtml;
  out = out.replace(/<(script|iframe|object|embed|applet|link|meta|base)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  out = out.replace(/<(script|iframe|object|embed|applet|link|meta|base)\b[^>]*\/?>/gi, "");
  out = out.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_full, cssBody: string) => {
    const cleanCss = sanitizeGraphicCss(cssBody, offline);
    return cleanCss ? `<style>${cleanCss}</style>` : "";
  });
  out = out.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  out = out.replace(/javascript\s*:/gi, "blocked:");
  if (offline) {
    out = out.replace(/url\(\s*['"]?\s*https?:\/\/[^)]+\)/gi, "none");
    out = out.replace(/\b(?:src|href|xlink:href)\s*=\s*(?:"https?:\/\/[^"]*"|'https?:\/\/[^']*')/gi, "");
  }
  return out.trim();
}

function isInlinableImageUri(uri: string): boolean {
  const trimmed = uri.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("data:") || trimmed.startsWith("#")) return false;
  if (/^(?:https?:|blob:|about:|javascript:|blocked:)/i.test(trimmed)) return false;
  if (trimmed.includes("{{")) return false;
  return true;
}

/**
 * Extracts deduplicated local or `asset:` image URIs referenced by `<img>`, SVG `<image>`,
 * or CSS `url(...)` inside sanitized `<h6-graphic>` markup so the renderer can preload and
 * inline them as base64 data URIs inside the sandboxed SVG `<foreignObject>`.
 */
export function extractGraphicImageUris(html: string, css = ""): string[] {
  const found = new Set<string>();
  const combined = css ? `${html}\n${css}` : html;

  // <img ... src="..."> and <image ... href="..." / xlink:href="...">
  const tagAttrRe = /<(?:img|image)\b[^>]*?\b(?:src|href|xlink:href)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
  let m: RegExpExecArray | null;
  while ((m = tagAttrRe.exec(html)) !== null) {
    const uri = (m[1] ?? m[2] ?? "").trim();
    if (isInlinableImageUri(uri)) found.add(uri);
  }

  // CSS url(...) inside <style> or inline style attributes
  const cssUrlRe = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)'"\s]+))\s*\)/gi;
  while ((m = cssUrlRe.exec(combined)) !== null) {
    const uri = (m[1] ?? m[2] ?? m[3] ?? "").trim();
    if (isInlinableImageUri(uri)) found.add(uri);
  }

  return Array.from(found);
}
