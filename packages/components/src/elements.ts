import { defaultComponentRegistry, type ComponentRegistry } from "./registry.js";

/**
 * Registers lightweight HTML custom elements in browser environments so
 * h6-* markup parses and upgrades cleanly without turning the DOM into a 3D renderer.
 */
export function registerCustomElements(registry: ComponentRegistry = defaultComponentRegistry): string[] {
  if (typeof globalThis.customElements === "undefined" || typeof globalThis.HTMLElement === "undefined") {
    return [];
  }
  const registered: string[] = [];
  for (const def of registry.list()) {
    if (!globalThis.customElements.get(def.tag)) {
      class H6Element extends globalThis.HTMLElement {
        static readonly h6Tag = def.tag;
      }
      globalThis.customElements.define(def.tag, H6Element);
      registered.push(def.tag);
    }
  }
  return registered;
}
