import { defaultComponentRegistry, type ComponentRegistry } from "./registry.js";

export interface AIComponentCatalogueEntry {
  tag: string;
  category: string;
  description: string;
  requiredAttributes: string[];
  optionalAttributes: Record<string, { type: string; values?: readonly string[]; default?: unknown }>;
  allowedParents: readonly string[];
  allowedChildren: readonly string[];
}

export interface AIComponentCatalogue {
  registryVersion: "0.1.0";
  components: AIComponentCatalogueEntry[];
}

/**
 * Generates a compact, token-efficient component catalogue directly from the
 * single-source-of-truth component registry for AI authoring tools and docs.
 */
export function generateAICatalogue(registry: ComponentRegistry = defaultComponentRegistry): AIComponentCatalogue {
  return {
    registryVersion: "0.1.0",
    components: registry.list().map((c) => {
      const requiredAttributes: string[] = [];
      const optionalAttributes: Record<string, { type: string; values?: readonly string[]; default?: unknown }> = {};
      for (const [name, attr] of Object.entries(c.attributes)) {
        if (attr.required) {
          requiredAttributes.push(name);
        } else {
          optionalAttributes[name] = {
            type: attr.type,
            ...(attr.values ? { values: attr.values } : {}),
            ...(attr.default !== undefined ? { default: attr.default } : {})
          };
        }
      }
      return {
        tag: c.tag,
        category: c.category,
        description: c.description,
        requiredAttributes,
        optionalAttributes,
        allowedParents: c.allowedParents,
        allowedChildren: c.allowedChildren
      };
    })
  };
}

/**
 * Generates TypeScript JSX / HTMLElementTagNameMap declarations from the same registry.
 */
export function generateTypeDeclarations(registry: ComponentRegistry = defaultComponentRegistry): string {
  const lines: string[] = [
    "// Auto-generated from @omega/html6-components registry",
    "declare global {",
    "  interface HTMLElementTagNameMap {"
  ];
  for (const c of registry.list()) {
    lines.push(`    "${c.tag}": HTMLElement;`);
  }
  lines.push("  }", "}", "export {};", "");
  return lines.join("\n");
}
