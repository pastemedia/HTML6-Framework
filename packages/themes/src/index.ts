import type { AssetLockEntry, ResolvedStyles } from "@omega/html6-ir";

export type MaterialProfile = "semiflat" | "toon" | "painterly" | "monoline" | "clay" | "pbr";

export interface ThemePack {
  id: string;
  name: string;
  version: string;
  description: string;
  materialProfile: MaterialProfile;
  shaderVariant: string;
  outline?: {
    enabled: boolean;
    thickness: number;
    color: string;
  };
  palette: {
    skyTop: string;
    skyBottom: string;
    ambient: string;
    keyLight: string;
    fillLight: string;
    fog: string;
    accent: string;
    subtitleBg: string;
    subtitleText: string;
  };
  lightingDefaults: {
    preset: "golden-hour" | "studio" | "moonlight" | "noir" | "overcast";
    exposure: number;
    shadowSoftness: number;
  };
  postDefaults: {
    bloom: number;
    vignette: number;
    grain: number;
    saturation: number;
    contrast: number;
  };
  assetRequirements: {
    requiresNormals: boolean;
    requiresPbrMaps: boolean;
    preferredMaterials: readonly string[];
  };
  fallbackTheme: string;
  cssVariables: ResolvedStyles;
}

export const THEME_SEMIFLAT: ThemePack = {
  id: "semiflat",
  name: "Semiflat Stylized",
  version: "0.1.0",
  description: "Clean modern stylized look with soft directional shading and crisp colors; optimal for low-VRAM and CPU preview.",
  materialProfile: "semiflat",
  shaderVariant: "lambert-soft",
  palette: {
    skyTop: "#6ca6e8",
    skyBottom: "#f5dec1",
    ambient: "#9bb6d4",
    keyLight: "#fff1d6",
    fillLight: "#b4d2f0",
    fog: "#dce8f4",
    accent: "#ff7e5f",
    subtitleBg: "rgba(15, 20, 30, 0.72)",
    subtitleText: "#f8fafc"
  },
  lightingDefaults: { preset: "studio", exposure: 1.05, shadowSoftness: 0.7 },
  postDefaults: { bloom: 0.12, vignette: 0.15, grain: 0, saturation: 1.08, contrast: 1.03 },
  assetRequirements: { requiresNormals: true, requiresPbrMaps: false, preferredMaterials: ["semiflat", "stylized", "pbr"] },
  fallbackTheme: "clay",
  cssVariables: {
    "--h6-material-profile": "semiflat",
    "--h6-shadow-softness": "0.7",
    "--h6-exposure": "1.05"
  }
};

export const THEME_ANIME: ThemePack = {
  id: "anime",
  name: "Anime Cel-Shaded",
  version: "0.1.0",
  description: "Stepped 3-band toon shading with crisp ink outlines and warm cinematic rim lighting.",
  materialProfile: "toon",
  shaderVariant: "toon-3band-outline",
  outline: { enabled: true, thickness: 0.018, color: "#1c1524" },
  palette: {
    skyTop: "#3b82d6",
    skyBottom: "#ffd3a5",
    ambient: "#9884b8",
    keyLight: "#ffe6bd",
    fillLight: "#9fc5ff",
    fog: "#f2d6c4",
    accent: "#ff4f79",
    subtitleBg: "rgba(16, 12, 24, 0.78)",
    subtitleText: "#fffdf7"
  },
  lightingDefaults: { preset: "golden-hour", exposure: 1.1, shadowSoftness: 0.25 },
  postDefaults: { bloom: 0.25, vignette: 0.18, grain: 0.02, saturation: 1.2, contrast: 1.08 },
  assetRequirements: { requiresNormals: true, requiresPbrMaps: false, preferredMaterials: ["toon", "stylized", "semiflat"] },
  fallbackTheme: "semiflat",
  cssVariables: {
    "--h6-material-profile": "toon",
    "--h6-shadow-softness": "0.25",
    "--h6-exposure": "1.1"
  }
};

export const THEME_PAINTERLY: ThemePack = {
  id: "painterly",
  name: "Painterly Gouache",
  version: "0.1.0",
  description: "Warm impressionistic shading with rich shadow tinting, gentle bloom, and subtle canvas grain.",
  materialProfile: "painterly",
  shaderVariant: "gouache-soft",
  palette: {
    skyTop: "#4f6d9a",
    skyBottom: "#f3c79b",
    ambient: "#8b6f86",
    keyLight: "#ffda9e",
    fillLight: "#8fb3c9",
    fog: "#e8cfb8",
    accent: "#d96b43",
    subtitleBg: "rgba(33, 24, 22, 0.76)",
    subtitleText: "#fdf4e3"
  },
  lightingDefaults: { preset: "golden-hour", exposure: 1.02, shadowSoftness: 0.85 },
  postDefaults: { bloom: 0.2, vignette: 0.28, grain: 0.08, saturation: 1.12, contrast: 0.98 },
  assetRequirements: { requiresNormals: true, requiresPbrMaps: false, preferredMaterials: ["painterly", "stylized", "pbr"] },
  fallbackTheme: "semiflat",
  cssVariables: {
    "--h6-material-profile": "painterly",
    "--h6-shadow-softness": "0.85",
    "--h6-exposure": "1.02"
  }
};

export const THEME_MONOLINE: ThemePack = {
  id: "monoline",
  name: "Monoline Blueprint",
  version: "0.1.0",
  description: "High-contrast graphic ink outlines on matte paper surfaces for explainers and technical storytelling.",
  materialProfile: "monoline",
  shaderVariant: "ink-flat-edge",
  outline: { enabled: true, thickness: 0.022, color: "#141821" },
  palette: {
    skyTop: "#f4f1ea",
    skyBottom: "#e9e3d5",
    ambient: "#ffffff",
    keyLight: "#ffffff",
    fillLight: "#e5e7eb",
    fog: "#f0ece2",
    accent: "#2563eb",
    subtitleBg: "rgba(20, 24, 33, 0.88)",
    subtitleText: "#ffffff"
  },
  lightingDefaults: { preset: "overcast", exposure: 1.0, shadowSoftness: 0.1 },
  postDefaults: { bloom: 0, vignette: 0.05, grain: 0.03, saturation: 0.45, contrast: 1.18 },
  assetRequirements: { requiresNormals: true, requiresPbrMaps: false, preferredMaterials: ["monoline", "stylized", "semiflat"] },
  fallbackTheme: "clay",
  cssVariables: {
    "--h6-material-profile": "monoline",
    "--h6-shadow-softness": "0.1",
    "--h6-exposure": "1.0"
  }
};

export const THEME_CLAY: ThemePack = {
  id: "clay",
  name: "Clay Maquette",
  version: "0.1.0",
  description: "Matte terracotta/neutral clay look ideal for blocking, lighting studies, and previs.",
  materialProfile: "clay",
  shaderVariant: "matte-clay",
  palette: {
    skyTop: "#d7d2ca",
    skyBottom: "#bdb6ac",
    ambient: "#c9c2b8",
    keyLight: "#fff6ea",
    fillLight: "#bfc8d6",
    fog: "#cbc5bc",
    accent: "#c26d53",
    subtitleBg: "rgba(32, 30, 28, 0.78)",
    subtitleText: "#f5f2ed"
  },
  lightingDefaults: { preset: "studio", exposure: 1.0, shadowSoftness: 0.8 },
  postDefaults: { bloom: 0.05, vignette: 0.2, grain: 0.02, saturation: 0.3, contrast: 1.05 },
  assetRequirements: { requiresNormals: true, requiresPbrMaps: false, preferredMaterials: ["clay", "pbr", "stylized", "semiflat"] },
  fallbackTheme: "semiflat",
  cssVariables: {
    "--h6-material-profile": "clay",
    "--h6-shadow-softness": "0.8",
    "--h6-exposure": "1.0"
  }
};

export const THEME_PBR: ThemePack = {
  id: "pbr",
  name: "Physically Based (PBR)",
  version: "0.1.0",
  description: "Standard metallic-roughness PBR rendering in linear color space with ACES Filmic tone mapping.",
  materialProfile: "pbr",
  shaderVariant: "pbr-standard",
  palette: {
    skyTop: "#2c5385",
    skyBottom: "#d8c4ae",
    ambient: "#7a8da6",
    keyLight: "#fff4e4",
    fillLight: "#8eb3d9",
    fog: "#c8d0da",
    accent: "#eab308",
    subtitleBg: "rgba(10, 12, 16, 0.78)",
    subtitleText: "#ffffff"
  },
  lightingDefaults: { preset: "golden-hour", exposure: 1.0, shadowSoftness: 0.65 },
  postDefaults: { bloom: 0.15, vignette: 0.2, grain: 0.03, saturation: 1.0, contrast: 1.04 },
  assetRequirements: { requiresNormals: true, requiresPbrMaps: true, preferredMaterials: ["pbr"] },
  fallbackTheme: "semiflat",
  cssVariables: {
    "--h6-material-profile": "pbr",
    "--h6-shadow-softness": "0.65",
    "--h6-exposure": "1.0"
  }
};

export const BUILTIN_THEMES: readonly ThemePack[] = [
  THEME_SEMIFLAT,
  THEME_ANIME,
  THEME_PAINTERLY,
  THEME_MONOLINE,
  THEME_CLAY,
  THEME_PBR
];

export class ThemeRegistry {
  private readonly themes = new Map<string, ThemePack>();

  constructor(initial: readonly ThemePack[] = BUILTIN_THEMES) {
    for (const pack of initial) {
      this.themes.set(pack.id, pack);
    }
  }

  register(pack: ThemePack): void {
    this.themes.set(pack.id, pack);
  }

  get(id: string): ThemePack | undefined {
    return this.themes.get(id);
  }

  resolve(id: string): ThemePack {
    return this.themes.get(id) ?? THEME_SEMIFLAT;
  }

  list(): ThemePack[] {
    return Array.from(this.themes.values());
  }

  checkAssetCompatibility(themeId: string, asset: AssetLockEntry): { compatible: boolean; warning?: string } {
    const theme = this.resolve(themeId);
    if (asset.compatibleThemes && asset.compatibleThemes.length > 0 && !asset.compatibleThemes.includes(theme.id)) {
      return {
        compatible: false,
        warning: `Asset "${asset.id}@${asset.version}" declares compatible themes [${asset.compatibleThemes.join(", ")}], not "${theme.id}". Falling back to "${theme.fallbackTheme}" aesthetics where unsupported.`
      };
    }
    if (theme.assetRequirements.requiresPbrMaps && asset.materialProfile && asset.materialProfile !== "pbr") {
      return {
        compatible: false,
        warning: `Theme "${theme.id}" prefers PBR material maps; asset "${asset.id}@${asset.version}" uses "${asset.materialProfile}".`
      };
    }
    return { compatible: true };
  }
}

export const defaultThemeRegistry = new ThemeRegistry();

export function registerTheme(pack: ThemePack): void {
  defaultThemeRegistry.register(pack);
}

export function getTheme(id: string): ThemePack | undefined {
  return defaultThemeRegistry.get(id);
}

export function resolveTheme(id: string): ThemePack {
  return defaultThemeRegistry.resolve(id);
}

export function listThemes(): ThemePack[] {
  return defaultThemeRegistry.list();
}
