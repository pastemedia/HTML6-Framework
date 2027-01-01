import type { ComponentDefinition } from "@omega/html6-components";
import { registerComponent } from "@omega/html6-components";
import type { ThemePack } from "@omega/html6-themes";
import { registerTheme } from "@omega/html6-themes";
import {
  createCanvas2DSoftwareAdapter,
  createThreeWebGL2Adapter,
  createThreeWebGPUAdapter,
  type RendererAdapter
} from "@omega/html6-renderer-three";

export type PluginPermission = "components" | "themes" | "renderer" | "effects";

export interface Html6Plugin {
  name: string;
  version: string;
  capabilities: readonly string[];
  permissions: readonly PluginPermission[];
  components?: readonly ComponentDefinition[];
  themes?: readonly ThemePack[];
  renderers?: Record<string, () => RendererAdapter>;
}

const rendererFactories = new Map<string, () => RendererAdapter>([
  ["three-webgl2", createThreeWebGL2Adapter],
  ["three-webgpu", createThreeWebGPUAdapter],
  ["auto", createThreeWebGL2Adapter],
  ["webgl2", createThreeWebGL2Adapter],
  ["webgpu", createThreeWebGPUAdapter],
  ["canvas2d", createCanvas2DSoftwareAdapter],
  ["software", createCanvas2DSoftwareAdapter]
]);

const registeredPlugins = new Map<string, Html6Plugin>();

export function registerRenderer(id: string, factory: () => RendererAdapter): void {
  rendererFactories.set(id, factory);
}

export function createRenderer(backend = "auto"): RendererAdapter {
  const factory = rendererFactories.get(backend) ?? rendererFactories.get("auto");
  if (!factory) {
    throw new Error(`No renderer adapter registered for backend "${backend}".`);
  }
  return factory();
}

export function listRenderers(): string[] {
  return Array.from(rendererFactories.keys());
}

export function registerPlugin(plugin: Html6Plugin, allowedPermissions: readonly PluginPermission[] = ["components", "themes", "renderer", "effects"]): void {
  for (const perm of plugin.permissions) {
    if (!allowedPermissions.includes(perm)) {
      throw new Error(`Plugin "${plugin.name}@${plugin.version}" requested denied permission "${perm}".`);
    }
  }
  if (plugin.components && plugin.permissions.includes("components")) {
    for (const c of plugin.components) registerComponent(c);
  }
  if (plugin.themes && plugin.permissions.includes("themes")) {
    for (const t of plugin.themes) registerTheme(t);
  }
  if (plugin.renderers && plugin.permissions.includes("renderer")) {
    for (const [id, factory] of Object.entries(plugin.renderers)) {
      registerRenderer(id, factory);
    }
  }
  registeredPlugins.set(plugin.name, plugin);
}

export function listPlugins(): Html6Plugin[] {
  return Array.from(registeredPlugins.values());
}
