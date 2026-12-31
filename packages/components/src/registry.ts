import { BUILTIN_COMPONENTS, type ComponentDefinition } from "./definitions.js";

export class ComponentRegistry {
  private readonly components = new Map<string, ComponentDefinition>();

  constructor(initial: readonly ComponentDefinition[] = BUILTIN_COMPONENTS) {
    for (const def of initial) {
      this.components.set(def.tag.toLowerCase(), def);
    }
  }

  register(def: ComponentDefinition): void {
    const tag = def.tag.toLowerCase();
    if (!/^[a-z][a-z0-9]*-[a-z0-9-]+$/.test(tag)) {
      throw new Error(`Invalid custom element tag "${def.tag}". Must be lowercase and hyphenated.`);
    }
    this.components.set(tag, { ...def, tag });
  }

  get(tag: string): ComponentDefinition | undefined {
    return this.components.get(tag.toLowerCase());
  }

  has(tag: string): boolean {
    return this.components.has(tag.toLowerCase());
  }

  list(): ComponentDefinition[] {
    return Array.from(this.components.values());
  }

  clone(): ComponentRegistry {
    return new ComponentRegistry(this.list());
  }
}

export const defaultComponentRegistry = new ComponentRegistry();

export function registerComponent(def: ComponentDefinition): void {
  defaultComponentRegistry.register(def);
}

export function getComponent(tag: string): ComponentDefinition | undefined {
  return defaultComponentRegistry.get(tag);
}

export function listComponents(): ComponentDefinition[] {
  return defaultComponentRegistry.list();
}
