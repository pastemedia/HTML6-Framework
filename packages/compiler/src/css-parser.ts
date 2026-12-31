import type { SourceLocation } from "@omega/html6-ir";
import type { UserStyleRule } from "@omega/html6-utilities";

/**
 * Lightweight, safe CSS rule parser extracting --h6-* custom property
 * declarations without ever evaluating arbitrary CSS expressions.
 */
export function parseCssRules(cssText: string, file?: string, startLineOffset = 0): UserStyleRule[] {
  const rules: UserStyleRule[] = [];
  // Strip block comments while preserving newlines so line numbers stay accurate.
  const stripped = cssText.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));

  // Strip @layer ...; statements and unwrap @layer blocks simply.
  const cleaned = stripped.replace(/@layer\s+[^{;]+;/g, (m) => m.replace(/[^\n]/g, " "));

  let idx = 0;
  let sourceOrder = 0;
  const len = cleaned.length;

  const lineAt = (pos: number): number => {
    let line = 1 + startLineOffset;
    for (let i = 0; i < pos && i < len; i++) {
      if (cleaned.charCodeAt(i) === 10) line++;
    }
    return line;
  };

  while (idx < len) {
    const open = cleaned.indexOf("{", idx);
    if (open === -1) break;
    const header = cleaned.slice(idx, open).trim();

    // Unwrap @layer name { ... } container blocks rather than treating them as selector rules
    if (header.startsWith("@layer") || header.startsWith("@media")) {
      idx = open + 1;
      continue;
    }

    const close = cleaned.indexOf("}", open + 1);
    if (close === -1) break;

    const body = cleaned.slice(open + 1, close);
    const declarations: Record<string, string> = {};
    for (const part of body.split(";")) {
      const colon = part.indexOf(":");
      if (colon === -1) continue;
      const prop = part.slice(0, colon).trim();
      const val = part.slice(colon + 1).trim();
      if (prop.startsWith("--h6-") && val.length > 0) {
        declarations[prop] = val;
      }
    }

    if (Object.keys(declarations).length > 0) {
      const loc: SourceLocation = {
        ...(file ? { file } : {}),
        line: lineAt(idx),
        column: 1
      };
      for (const selector of header.split(",")) {
        const trimmedSelector = selector.trim();
        if (!trimmedSelector) continue;
        rules.push({
          selector: trimmedSelector,
          declarations,
          sourceOrder: sourceOrder++,
          location: loc
        });
      }
    }

    idx = close + 1;
  }

  return rules;
}

export function parseInlineStyle(styleAttr: string | undefined): Record<string, string> {
  if (!styleAttr) return {};
  const result: Record<string, string> = {};
  for (const part of styleAttr.split(";")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    const prop = part.slice(0, colon).trim();
    const val = part.slice(colon + 1).trim();
    if (prop && val) {
      result[prop] = val;
    }
  }
  return result;
}
