/**
 * Optional Shorthand Compiler (Spec §4 & §11).
 * Lowers concise, AI-friendly shorthand tags (<film>, <scene>, <actor>, <shot>, etc.)
 * deterministically into standards-compliant hyphenated <h6-*> custom elements.
 *
 * Shorthand is strictly opt-in; browser-native authoring always uses <h6-*>.
 */
export const SHORTHAND_TAGS = [
  "film",
  "scene",
  "layer",
  "world",
  "prop",
  "matte",
  "cutout",
  "actor",
  "camera",
  "light",
  "timeline",
  "shot",
  "action",
  "keyframe",
  "dialogue",
  "music",
  "sound",
  "transition",
  "effect",
  "subtitle"
] as const;

const SHORTHAND_SET = new Set<string>(SHORTHAND_TAGS);

/**
 * Desugars shorthand film tags (<film>...</film>) into canonical <h6-film>...</h6-film>
 * while preserving comments, attributes, text content, and standard HTML elements (<head>, <style>, etc.).
 * Also supports self-closing shorthand (<actor id="hero" src="asset:hero@1" /> -> <h6-actor ...></h6-actor>).
 */
export function desugarShorthandHtml6(source: string): string {
  // Handle comments verbatim so tags inside <!-- ... --> are never rewritten
  const parts = source.split(/(<!--[\s\S]*?-->)/g);
  return parts
    .map((segment) => {
      if (segment.startsWith("<!--")) return segment;

      // 1. Self-closing shorthand tags -> explicit closing h6-* tags (HTML5 custom elements cannot be self-closing)
      let out = segment.replace(
        /<([a-z][a-z0-9]*)(\s[^<>]*?)?\s*\/>/gi,
        (full, rawTag: string, attrs: string | undefined) => {
          const lower = rawTag.toLowerCase();
          if (!SHORTHAND_SET.has(lower)) return full;
          return `<h6-${lower}${attrs ?? ""}></h6-${lower}>`;
        }
      );

      // 2. Opening & closing shorthand tags -> <h6-tag> / </h6-tag>
      out = out.replace(
        /<(\/?)([a-z][a-z0-9]*)(\s[^<>]*?)?>/gi,
        (full, slash: string, rawTag: string, attrs: string | undefined) => {
          const lower = rawTag.toLowerCase();
          if (!SHORTHAND_SET.has(lower)) return full;
          return `<${slash}h6-${lower}${attrs ?? ""}>`;
        }
      );

      return out;
    })
    .join("");
}

export function isShorthandHtml6(source: string): boolean {
  return /<film\b/i.test(source) && !/<h6-film\b/i.test(source);
}
