import type { ResolvedStyles } from "@omega/html6-ir";

export interface UtilityDefinition {
  className: string;
  family:
    | "position"
    | "rotation"
    | "scale"
    | "visibility"
    | "material"
    | "lens"
    | "framing"
    | "camera-motion"
    | "lighting"
    | "weather"
    | "atmosphere"
    | "animation"
    | "emotion"
    | "post"
    | "transition"
    | "subtitle"
    | "quality"
    | "theme";
  declarations: ResolvedStyles;
  description: string;
  /** Documented stylesheet order index (lower comes first; higher wins when two utilities conflict). */
  order: number;
}

type RawUtility = Omit<UtilityDefinition, "order">;

const RAW_UTILITIES: readonly RawUtility[] = [
  // Theme utilities
  { className: "theme-semiflat", family: "theme", declarations: { "--h6-theme": "semiflat", "--h6-material-profile": "semiflat" }, description: "Apply Semiflat theme pack." },
  { className: "theme-anime", family: "theme", declarations: { "--h6-theme": "anime", "--h6-material-profile": "toon" }, description: "Apply Anime cel-shaded theme pack." },
  { className: "theme-painterly", family: "theme", declarations: { "--h6-theme": "painterly", "--h6-material-profile": "painterly" }, description: "Apply Painterly gouache theme pack." },
  { className: "theme-monoline", family: "theme", declarations: { "--h6-theme": "monoline", "--h6-material-profile": "monoline" }, description: "Apply Monoline blueprint theme pack." },
  { className: "theme-clay", family: "theme", declarations: { "--h6-theme": "clay", "--h6-material-profile": "clay" }, description: "Apply Clay maquette theme pack." },
  { className: "theme-pbr", family: "theme", declarations: { "--h6-theme": "pbr", "--h6-material-profile": "pbr" }, description: "Apply PBR physically-based theme pack." },

  // Position, rotation, scale, visibility
  { className: "pos-origin", family: "position", declarations: { "--h6-position": "0 0 0" }, description: "Place at world origin." },
  { className: "pos-left", family: "position", declarations: { "--h6-position": "-2 0 0" }, description: "Place stage left (-2m X)." },
  { className: "pos-right", family: "position", declarations: { "--h6-position": "2 0 0" }, description: "Place stage right (+2m X)." },
  { className: "pos-foreground", family: "position", declarations: { "--h6-position": "0 0 2" }, description: "Place in foreground (+2m Z)." },
  { className: "pos-background", family: "position", declarations: { "--h6-position": "0 0 -4" }, description: "Place in background (-4m Z)." },
  { className: "rot-face-camera", family: "rotation", declarations: { "--h6-rotation": "0 0 0" }, description: "Face camera (+Z)." },
  { className: "rot-face-left", family: "rotation", declarations: { "--h6-rotation": "0 -90 0" }, description: "Face stage left." },
  { className: "rot-face-right", family: "rotation", declarations: { "--h6-rotation": "0 90 0" }, description: "Face stage right." },
  { className: "rot-face-away", family: "rotation", declarations: { "--h6-rotation": "0 180 0" }, description: "Face away from camera." },
  { className: "scale-sm", family: "scale", declarations: { "--h6-scale": "0.75 0.75 0.75" }, description: "75% uniform scale." },
  { className: "scale-md", family: "scale", declarations: { "--h6-scale": "1 1 1" }, description: "100% uniform scale." },
  { className: "scale-lg", family: "scale", declarations: { "--h6-scale": "1.35 1.35 1.35" }, description: "135% uniform scale." },
  { className: "visible", family: "visibility", declarations: { "--h6-visible": "true" }, description: "Show object." },
  { className: "hidden", family: "visibility", declarations: { "--h6-visible": "false" }, description: "Hide object." },

  // Material & shadows
  { className: "mat-matte", family: "material", declarations: { "--h6-roughness": "0.9", "--h6-metalness": "0" }, description: "Matte surface." },
  { className: "mat-glossy", family: "material", declarations: { "--h6-roughness": "0.18", "--h6-metalness": "0.05" }, description: "Glossy surface." },
  { className: "mat-metallic", family: "material", declarations: { "--h6-roughness": "0.25", "--h6-metalness": "0.9" }, description: "Metallic surface." },
  { className: "shadow-none", family: "material", declarations: { "--h6-cast-shadow": "false", "--h6-shadow-softness": "0" }, description: "Disable shadows." },
  { className: "shadow-hard", family: "material", declarations: { "--h6-cast-shadow": "true", "--h6-shadow-softness": "0.2" }, description: "Crisp hard shadows." },
  { className: "shadow-soft", family: "material", declarations: { "--h6-cast-shadow": "true", "--h6-shadow-softness": "0.7" }, description: "Soft cinematic shadows." },

  // Lens utilities (36mm filmback reference)
  { className: "lens-24", family: "lens", declarations: { "--h6-focal-length": "24mm" }, description: "24mm wide-angle lens." },
  { className: "lens-35", family: "lens", declarations: { "--h6-focal-length": "35mm" }, description: "35mm narrative standard lens." },
  { className: "lens-50", family: "lens", declarations: { "--h6-focal-length": "50mm" }, description: "50mm natural perspective lens." },
  { className: "lens-85", family: "lens", declarations: { "--h6-focal-length": "85mm" }, description: "85mm portrait telephoto lens." },
  { className: "lens-135", family: "lens", declarations: { "--h6-focal-length": "135mm" }, description: "135mm compressed telephoto lens." },

  // Framing presets
  { className: "shot-establishing", family: "framing", declarations: { "--h6-camera-framing": "establishing" }, description: "Establishing wide location framing." },
  { className: "shot-wide", family: "framing", declarations: { "--h6-camera-framing": "wide" }, description: "Wide full-body & environment framing." },
  { className: "shot-medium", family: "framing", declarations: { "--h6-camera-framing": "medium" }, description: "Medium waist-up framing." },
  { className: "shot-closeup", family: "framing", declarations: { "--h6-camera-framing": "close-up" }, description: "Close-up head-and-shoulders framing." },
  { className: "shot-ecu", family: "framing", declarations: { "--h6-camera-framing": "extreme-close-up" }, description: "Extreme close-up face detail framing." },
  { className: "shot-ots", family: "framing", declarations: { "--h6-camera-framing": "over-shoulder" }, description: "Over-the-shoulder dialogue framing." },
  { className: "shot-two-shot", family: "framing", declarations: { "--h6-camera-framing": "two-shot" }, description: "Two-actor balanced framing." },

  // Camera motion presets
  { className: "move-static", family: "camera-motion", declarations: { "--h6-camera-motion": "static" }, description: "Locked-off tripod camera." },
  { className: "move-dolly-in", family: "camera-motion", declarations: { "--h6-camera-motion": "dolly-in" }, description: "Smooth forward dolly push." },
  { className: "move-dolly-out", family: "camera-motion", declarations: { "--h6-camera-motion": "dolly-out" }, description: "Smooth backward dolly pull." },
  { className: "move-orbit", family: "camera-motion", declarations: { "--h6-camera-motion": "orbit" }, description: "Arc orbit around subject." },
  { className: "move-pan-left", family: "camera-motion", declarations: { "--h6-camera-motion": "pan-left" }, description: "Horizontal pan left." },
  { className: "move-pan-right", family: "camera-motion", declarations: { "--h6-camera-motion": "pan-right" }, description: "Horizontal pan right." },
  { className: "move-crane-up", family: "camera-motion", declarations: { "--h6-camera-motion": "crane-up" }, description: "Rising crane reveal." },
  { className: "move-crane-down", family: "camera-motion", declarations: { "--h6-camera-motion": "crane-down" }, description: "Descending crane entry." },
  { className: "move-tracking", family: "camera-motion", declarations: { "--h6-camera-motion": "tracking" }, description: "Lateral tracking follow." },
  { className: "move-rack-focus", family: "camera-motion", declarations: { "--h6-camera-motion": "rack-focus" }, description: "Focus shift between subjects." },
  { className: "move-handheld", family: "camera-motion", declarations: { "--h6-camera-motion": "handheld" }, description: "Deterministic seeded organic handheld motion." },

  // Lighting presets
  { className: "light-golden-hour", family: "lighting", declarations: { "--h6-light-preset": "golden-hour", "--h6-light-color": "#ffcf96", "--h6-light-intensity": "1.35" }, description: "Warm low-angle golden hour sunlight." },
  { className: "light-studio", family: "lighting", declarations: { "--h6-light-preset": "studio", "--h6-light-color": "#ffffff", "--h6-light-intensity": "1.1" }, description: "Balanced three-point studio lighting." },
  { className: "light-moonlight", family: "lighting", declarations: { "--h6-light-preset": "moonlight", "--h6-light-color": "#8cb4ff", "--h6-light-intensity": "0.65" }, description: "Cool blue-silver night illumination." },
  { className: "light-noir", family: "lighting", declarations: { "--h6-light-preset": "noir", "--h6-light-color": "#f5f5f5", "--h6-light-intensity": "1.45" }, description: "High-contrast directional noir key." },
  { className: "light-overcast", family: "lighting", declarations: { "--h6-light-preset": "overcast", "--h6-light-color": "#dce4ee", "--h6-light-intensity": "0.9" }, description: "Diffused overcast daylight." },

  // Weather & atmosphere
  { className: "fog-none", family: "atmosphere", declarations: { "--h6-fog-density": "0" }, description: "Clear air without fog." },
  { className: "fog-light", family: "atmosphere", declarations: { "--h6-fog-density": "0.015" }, description: "Light atmospheric haze." },
  { className: "fog-dense", family: "atmosphere", declarations: { "--h6-fog-density": "0.045" }, description: "Dense misty atmosphere." },
  { className: "weather-clear", family: "weather", declarations: { "--h6-weather": "clear" }, description: "Clear weather." },
  { className: "weather-rain", family: "weather", declarations: { "--h6-weather": "rain" }, description: "Stylized deterministic rainfall." },

  // Animation speed & facial emotion
  { className: "speed-slow", family: "animation", declarations: { "--h6-anim-speed": "0.6" }, description: "Slow-motion clip speed (0.6x)." },
  { className: "speed-normal", family: "animation", declarations: { "--h6-anim-speed": "1" }, description: "Normal clip speed (1.0x)." },
  { className: "speed-fast", family: "animation", declarations: { "--h6-anim-speed": "1.5" }, description: "Accelerated clip speed (1.5x)." },
  { className: "emotion-neutral", family: "emotion", declarations: { "--h6-emotion": "neutral" }, description: "Neutral expression." },
  { className: "emotion-happy", family: "emotion", declarations: { "--h6-emotion": "happy" }, description: "Warm smiling expression." },
  { className: "emotion-sad", family: "emotion", declarations: { "--h6-emotion": "sad" }, description: "Downcast expression." },
  { className: "emotion-angry", family: "emotion", declarations: { "--h6-emotion": "angry" }, description: "Furrowed brow expression." },
  { className: "emotion-surprised", family: "emotion", declarations: { "--h6-emotion": "surprised" }, description: "Wide-eyed surprised expression." },

  // Post-processing
  { className: "post-bloom", family: "post", declarations: { "--h6-post-bloom": "0.35" }, description: "Soft highlight bloom." },
  { className: "post-vignette", family: "post", declarations: { "--h6-post-vignette": "0.35" }, description: "Cinematic edge vignette." },
  { className: "post-grain", family: "post", declarations: { "--h6-post-grain": "0.06" }, description: "Subtle film grain." },

  // Transitions
  { className: "transition-cut", family: "transition", declarations: { "--h6-transition": "cut" }, description: "Hard editorial cut." },
  { className: "transition-fade", family: "transition", declarations: { "--h6-transition": "fade" }, description: "Fade transition." },
  { className: "transition-crossfade", family: "transition", declarations: { "--h6-transition": "crossfade" }, description: "Cross-dissolve between scenes." },

  // Subtitle layout
  { className: "subtitle-bottom", family: "subtitle", declarations: { "--h6-subtitle-position": "bottom" }, description: "Lower-third subtitle placement." },
  { className: "subtitle-top", family: "subtitle", declarations: { "--h6-subtitle-position": "top" }, description: "Top-bar subtitle placement." },
  { className: "subtitle-cinema", family: "subtitle", declarations: { "--h6-subtitle-position": "cinema" }, description: "Letterbox cinema subtitle styling." },

  // Quality profiles
  { className: "quality-low", family: "quality", declarations: { "--h6-quality": "low", "--h6-render-scale": "0.5" }, description: "Low quality preview (0.5x scale)." },
  { className: "quality-medium", family: "quality", declarations: { "--h6-quality": "medium", "--h6-render-scale": "0.75" }, description: "Medium quality (0.75x scale)." },
  { className: "quality-high", family: "quality", declarations: { "--h6-quality": "high", "--h6-render-scale": "1" }, description: "Full native resolution quality (1.0x)." },
  { className: "quality-auto", family: "quality", declarations: { "--h6-quality": "auto", "--h6-render-scale": "1" }, description: "Automatic hardware-adaptive quality." }
];

export const BUILTIN_UTILITIES: readonly UtilityDefinition[] = RAW_UTILITIES.map((u, idx) => ({
  ...u,
  order: idx
}));

export const UTILITY_MAP: ReadonlyMap<string, UtilityDefinition> = new Map(
  BUILTIN_UTILITIES.map((u) => [u.className, u])
);

/**
 * Supports both unprefixed ("lens-50") and Bootstrap-safe prefixed ("h6-lens-50") utility lookup.
 */
export function lookupUtility(className: string): UtilityDefinition | undefined {
  const direct = UTILITY_MAP.get(className);
  if (direct) return direct;
  if (className.startsWith("h6-")) {
    return UTILITY_MAP.get(className.slice(3));
  }
  return undefined;
}
