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
    | "grading"
    | "transition"
    | "subtitle"
    | "guides"
    | "quality"
    | "theme";
  declarations: ResolvedStyles;
  description: string;
  /** Documented stylesheet order index (lower comes first; higher wins when two utilities conflict). */
  order: number;
}

type RawUtility = Omit<UtilityDefinition, "order">;

const RAW_UTILITIES: readonly RawUtility[] = [
  // Theme packs
  { className: "theme-semiflat", family: "theme", declarations: { "--h6-theme": "semiflat", "--h6-material-profile": "semiflat" }, description: "Apply Semiflat stylized theme pack." },
  { className: "theme-anime", family: "theme", declarations: { "--h6-theme": "anime", "--h6-material-profile": "toon" }, description: "Apply Anime cel-shaded theme pack." },
  { className: "theme-painterly", family: "theme", declarations: { "--h6-theme": "painterly", "--h6-material-profile": "painterly" }, description: "Apply Painterly gouache theme pack." },
  { className: "theme-monoline", family: "theme", declarations: { "--h6-theme": "monoline", "--h6-material-profile": "monoline" }, description: "Apply Monoline blueprint theme pack." },
  { className: "theme-clay", family: "theme", declarations: { "--h6-theme": "clay", "--h6-material-profile": "clay" }, description: "Apply Clay maquette theme pack." },
  { className: "theme-pbr", family: "theme", declarations: { "--h6-theme": "pbr", "--h6-material-profile": "pbr" }, description: "Apply PBR physically-based theme pack." },

  // Position presets & spatial grid
  { className: "pos-origin", family: "position", declarations: { "--h6-position": "0 0 0" }, description: "Place at world origin (0, 0, 0)." },
  { className: "pos-far-left", family: "position", declarations: { "--h6-position": "-4 0 0" }, description: "Place far stage left (-4m X)." },
  { className: "pos-left", family: "position", declarations: { "--h6-position": "-2 0 0" }, description: "Place stage left (-2m X)." },
  { className: "pos-mid-left", family: "position", declarations: { "--h6-position": "-1 0 0" }, description: "Place slightly left (-1m X)." },
  { className: "pos-mid-right", family: "position", declarations: { "--h6-position": "1 0 0" }, description: "Place slightly right (+1m X)." },
  { className: "pos-right", family: "position", declarations: { "--h6-position": "2 0 0" }, description: "Place stage right (+2m X)." },
  { className: "pos-far-right", family: "position", declarations: { "--h6-position": "4 0 0" }, description: "Place far stage right (+4m X)." },
  { className: "pos-foreground", family: "position", declarations: { "--h6-position": "0 0 2" }, description: "Place in foreground (+2m Z)." },
  { className: "pos-near", family: "position", declarations: { "--h6-position": "0 0 4" }, description: "Place close foreground (+4m Z)." },
  { className: "pos-midground", family: "position", declarations: { "--h6-position": "0 0 -2" }, description: "Place in midground (-2m Z)." },
  { className: "pos-background", family: "position", declarations: { "--h6-position": "0 0 -4" }, description: "Place in background (-4m Z)." },
  { className: "pos-horizon", family: "position", declarations: { "--h6-position": "0 0 -10" }, description: "Place near horizon (-10m Z)." },
  { className: "pos-elevated", family: "position", declarations: { "--h6-position": "0 1.5 0" }, description: "Elevate 1.5m above ground." },
  { className: "pos-high", family: "position", declarations: { "--h6-position": "0 3 0" }, description: "Elevate 3m above ground." },

  // Rotation presets
  { className: "rot-face-camera", family: "rotation", declarations: { "--h6-rotation": "0 0 0" }, description: "Face camera (+Z)." },
  { className: "rot-y-30", family: "rotation", declarations: { "--h6-rotation": "0 30 0" }, description: "Rotate +30° yaw." },
  { className: "rot-y-45", family: "rotation", declarations: { "--h6-rotation": "0 45 0" }, description: "Rotate +45° yaw (three-quarter)." },
  { className: "rot-y-60", family: "rotation", declarations: { "--h6-rotation": "0 60 0" }, description: "Rotate +60° yaw." },
  { className: "rot-face-right", family: "rotation", declarations: { "--h6-rotation": "0 90 0" }, description: "Face stage right (+90° yaw)." },
  { className: "rot-y-135", family: "rotation", declarations: { "--h6-rotation": "0 135 0" }, description: "Rotate +135° yaw." },
  { className: "rot-face-away", family: "rotation", declarations: { "--h6-rotation": "0 180 0" }, description: "Face away from camera (180°)." },
  { className: "rot-y--30", family: "rotation", declarations: { "--h6-rotation": "0 -30 0" }, description: "Rotate -30° yaw." },
  { className: "rot-y--45", family: "rotation", declarations: { "--h6-rotation": "0 -45 0" }, description: "Rotate -45° yaw." },
  { className: "rot-y--60", family: "rotation", declarations: { "--h6-rotation": "0 -60 0" }, description: "Rotate -60° yaw." },
  { className: "rot-face-left", family: "rotation", declarations: { "--h6-rotation": "0 -90 0" }, description: "Face stage left (-90° yaw)." },
  { className: "rot-y--135", family: "rotation", declarations: { "--h6-rotation": "0 -135 0" }, description: "Rotate -135° yaw." },
  { className: "rot-tilt-up", family: "rotation", declarations: { "--h6-rotation": "-15 0 0" }, description: "Tilt upward 15°." },
  { className: "rot-tilt-down", family: "rotation", declarations: { "--h6-rotation": "15 0 0" }, description: "Tilt downward 15°." },

  // Scale & visibility
  { className: "scale-xs", family: "scale", declarations: { "--h6-scale": "0.5 0.5 0.5" }, description: "50% uniform scale." },
  { className: "scale-sm", family: "scale", declarations: { "--h6-scale": "0.75 0.75 0.75" }, description: "75% uniform scale." },
  { className: "scale-md", family: "scale", declarations: { "--h6-scale": "1 1 1" }, description: "100% uniform scale." },
  { className: "scale-lg", family: "scale", declarations: { "--h6-scale": "1.35 1.35 1.35" }, description: "135% uniform scale." },
  { className: "scale-xl", family: "scale", declarations: { "--h6-scale": "1.8 1.8 1.8" }, description: "180% uniform scale." },
  { className: "scale-2x", family: "scale", declarations: { "--h6-scale": "2 2 2" }, description: "200% uniform scale." },
  { className: "visible", family: "visibility", declarations: { "--h6-visible": "true" }, description: "Show object." },
  { className: "hidden", family: "visibility", declarations: { "--h6-visible": "false" }, description: "Hide object." },
  { className: "opacity-25", family: "visibility", declarations: { "--h6-opacity": "0.25" }, description: "25% opacity." },
  { className: "opacity-50", family: "visibility", declarations: { "--h6-opacity": "0.5" }, description: "50% opacity." },
  { className: "opacity-75", family: "visibility", declarations: { "--h6-opacity": "0.75" }, description: "75% opacity." },
  { className: "opacity-100", family: "visibility", declarations: { "--h6-opacity": "1" }, description: "100% opaque." },

  // Material & shadows
  { className: "mat-matte", family: "material", declarations: { "--h6-roughness": "0.9", "--h6-metalness": "0" }, description: "Matte diffuse surface." },
  { className: "mat-satin", family: "material", declarations: { "--h6-roughness": "0.5", "--h6-metalness": "0.05" }, description: "Satin smooth surface." },
  { className: "mat-glossy", family: "material", declarations: { "--h6-roughness": "0.18", "--h6-metalness": "0.05" }, description: "Glossy specular surface." },
  { className: "mat-metallic", family: "material", declarations: { "--h6-roughness": "0.25", "--h6-metalness": "0.9" }, description: "Brushed metallic surface." },
  { className: "mat-chrome", family: "material", declarations: { "--h6-material-preset": "chrome", "--h6-roughness": "0.06", "--h6-metalness": "1" }, description: "Mirror studio chrome with procedural softbox reflections." },
  { className: "mat-glass", family: "material", declarations: { "--h6-material-preset": "glass", "--h6-roughness": "0.04", "--h6-metalness": "0.05" }, description: "Refractive physical studio glass with Fresnel rim and clearcoat." },
  { className: "mat-holographic", family: "material", declarations: { "--h6-material-preset": "holographic", "--h6-roughness": "0.18", "--h6-metalness": "0.7" }, description: "Iridescent rainbow-shifting holographic shader with animated glitter flecks." },
  { className: "mat-halftone", family: "material", declarations: { "--h6-material-preset": "halftone", "--h6-roughness": "0.85", "--h6-metalness": "0" }, description: "Graphic print halftone dot shading reactive to key light." },
  { className: "mat-wireframe-glow", family: "material", declarations: { "--h6-material-preset": "wireframe-glow", "--h6-roughness": "0.2", "--h6-metalness": "0.2" }, description: "Luminous cybernetic Fresnel rim and animated wireframe grid shader." },
  { className: "shadow-none", family: "material", declarations: { "--h6-cast-shadow": "false", "--h6-shadow-softness": "0" }, description: "Disable shadows." },
  { className: "shadow-hard", family: "material", declarations: { "--h6-cast-shadow": "true", "--h6-shadow-softness": "0.2" }, description: "Crisp hard shadows." },
  { className: "shadow-medium", family: "material", declarations: { "--h6-cast-shadow": "true", "--h6-shadow-softness": "0.5" }, description: "Balanced medium shadows." },
  { className: "shadow-soft", family: "material", declarations: { "--h6-cast-shadow": "true", "--h6-shadow-softness": "0.7" }, description: "Soft cinematic shadows." },
  { className: "shadow-ultra-soft", family: "material", declarations: { "--h6-cast-shadow": "true", "--h6-shadow-softness": "0.95" }, description: "Diffused ultra-soft shadows." },

  // Lens utilities (36mm filmback reference, ordered from wide to telephoto)
  { className: "lens-18", family: "lens", declarations: { "--h6-focal-length": "18mm" }, description: "18mm ultra-wide lens." },
  { className: "lens-24", family: "lens", declarations: { "--h6-focal-length": "24mm" }, description: "24mm wide-angle lens." },
  { className: "lens-28", family: "lens", declarations: { "--h6-focal-length": "28mm" }, description: "28mm documentary wide lens." },
  { className: "lens-35", family: "lens", declarations: { "--h6-focal-length": "35mm" }, description: "35mm narrative standard lens." },
  { className: "lens-50", family: "lens", declarations: { "--h6-focal-length": "50mm" }, description: "50mm natural perspective lens." },
  { className: "lens-70", family: "lens", declarations: { "--h6-focal-length": "70mm" }, description: "70mm medium telephoto lens." },
  { className: "lens-85", family: "lens", declarations: { "--h6-focal-length": "85mm" }, description: "85mm portrait telephoto lens." },
  { className: "lens-105", family: "lens", declarations: { "--h6-focal-length": "105mm" }, description: "105mm tight portrait lens." },
  { className: "lens-135", family: "lens", declarations: { "--h6-focal-length": "135mm" }, description: "135mm compressed telephoto lens." },
  { className: "lens-200", family: "lens", declarations: { "--h6-focal-length": "200mm" }, description: "200mm super-telephoto lens." },
  { className: "dof-shallow", family: "lens", declarations: { "--h6-aperture": "1.8" }, description: "Shallow f/1.8 depth of field." },
  { className: "dof-medium", family: "lens", declarations: { "--h6-aperture": "4.0" }, description: "Balanced f/4.0 depth of field." },
  { className: "dof-deep", family: "lens", declarations: { "--h6-aperture": "11.0" }, description: "Deep f/11.0 focus across scene." },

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
  { className: "light-dawn", family: "lighting", declarations: { "--h6-light-preset": "dawn", "--h6-light-color": "#ffb9a3", "--h6-light-intensity": "1.0" }, description: "Soft rose-amber dawn sunrise." },
  { className: "light-noon", family: "lighting", declarations: { "--h6-light-preset": "noon", "--h6-light-color": "#fffdf5", "--h6-light-intensity": "1.5" }, description: "Bright high-angle midday sun." },
  { className: "light-golden-hour", family: "lighting", declarations: { "--h6-light-preset": "golden-hour", "--h6-light-color": "#ffcf96", "--h6-light-intensity": "1.35" }, description: "Warm low-angle golden hour sunlight." },
  { className: "light-dusk", family: "lighting", declarations: { "--h6-light-preset": "dusk", "--h6-light-color": "#d68cb8", "--h6-light-intensity": "0.85" }, description: "Violet-orange twilight dusk." },
  { className: "light-studio", family: "lighting", declarations: { "--h6-light-preset": "studio", "--h6-light-color": "#ffffff", "--h6-light-intensity": "1.1" }, description: "Balanced three-point studio lighting." },
  { className: "light-moonlight", family: "lighting", declarations: { "--h6-light-preset": "moonlight", "--h6-light-color": "#8cb4ff", "--h6-light-intensity": "0.65" }, description: "Cool blue-silver night illumination." },
  { className: "light-neon", family: "lighting", declarations: { "--h6-light-preset": "neon", "--h6-light-color": "#67e8f9", "--h6-light-intensity": "1.25" }, description: "Stylized cyan-magenta neon lighting." },
  { className: "light-noir", family: "lighting", declarations: { "--h6-light-preset": "noir", "--h6-light-color": "#f5f5f5", "--h6-light-intensity": "1.45" }, description: "High-contrast directional noir key." },
  { className: "light-overcast", family: "lighting", declarations: { "--h6-light-preset": "overcast", "--h6-light-color": "#dce4ee", "--h6-light-intensity": "0.9" }, description: "Diffused overcast daylight." },
  { className: "exposure-dark", family: "lighting", declarations: { "--h6-exposure": "0.75" }, description: "Underexposed moody exposure (0.75)." },
  { className: "exposure-normal", family: "lighting", declarations: { "--h6-exposure": "1.0" }, description: "Balanced neutral exposure (1.0)." },
  { className: "exposure-bright", family: "lighting", declarations: { "--h6-exposure": "1.3" }, description: "High-key bright exposure (1.3)." },

  // Weather & atmosphere
  { className: "fog-none", family: "atmosphere", declarations: { "--h6-fog-density": "0" }, description: "Clear air without fog." },
  { className: "fog-light", family: "atmosphere", declarations: { "--h6-fog-density": "0.015" }, description: "Light atmospheric haze." },
  { className: "fog-medium", family: "atmosphere", declarations: { "--h6-fog-density": "0.028" }, description: "Medium valley mist." },
  { className: "fog-dense", family: "atmosphere", declarations: { "--h6-fog-density": "0.045" }, description: "Dense misty atmosphere." },
  { className: "weather-clear", family: "weather", declarations: { "--h6-weather": "clear" }, description: "Clear weather." },
  { className: "weather-rain", family: "weather", declarations: { "--h6-weather": "rain" }, description: "Deterministic seeded 3D rainfall." },
  { className: "weather-snow", family: "weather", declarations: { "--h6-weather": "snow" }, description: "Deterministic seeded drifting snowfall." },
  { className: "weather-dust", family: "weather", declarations: { "--h6-weather": "dust" }, description: "Floating golden atmospheric dust motes." },

  // Animation speed, easing, looping & facial emotion
  { className: "speed-025", family: "animation", declarations: { "--h6-anim-speed": "0.25" }, description: "Ultra slow-motion (0.25x)." },
  { className: "speed-05", family: "animation", declarations: { "--h6-anim-speed": "0.5" }, description: "Half-speed slow motion (0.5x)." },
  { className: "speed-slow", family: "animation", declarations: { "--h6-anim-speed": "0.6" }, description: "Slow-motion clip speed (0.6x)." },
  { className: "speed-normal", family: "animation", declarations: { "--h6-anim-speed": "1" }, description: "Normal clip speed (1.0x)." },
  { className: "speed-fast", family: "animation", declarations: { "--h6-anim-speed": "1.5" }, description: "Accelerated clip speed (1.5x)." },
  { className: "speed-20", family: "animation", declarations: { "--h6-anim-speed": "2" }, description: "Double speed (2.0x)." },
  { className: "ease-step", family: "animation", declarations: { "--h6-easing": "step" }, description: "Stepped hold interpolation." },
  { className: "ease-linear", family: "animation", declarations: { "--h6-easing": "linear" }, description: "Constant linear interpolation." },
  { className: "ease-cubic", family: "animation", declarations: { "--h6-easing": "cubic" }, description: "Smooth cubic ease-in-out interpolation." },
  { className: "loop-once", family: "animation", declarations: { "--h6-loop": "once" }, description: "Play clip once and hold." },
  { className: "loop-repeat", family: "animation", declarations: { "--h6-loop": "repeat" }, description: "Loop clip seamlessly." },
  { className: "loop-pingpong", family: "animation", declarations: { "--h6-loop": "pingpong" }, description: "Alternate forward/reverse clip loop." },
  { className: "emotion-neutral", family: "emotion", declarations: { "--h6-emotion": "neutral" }, description: "Neutral expression." },
  { className: "emotion-happy", family: "emotion", declarations: { "--h6-emotion": "happy" }, description: "Warm smiling expression." },
  { className: "emotion-sad", family: "emotion", declarations: { "--h6-emotion": "sad" }, description: "Downcast expression." },
  { className: "emotion-angry", family: "emotion", declarations: { "--h6-emotion": "angry" }, description: "Furrowed brow expression." },
  { className: "emotion-surprised", family: "emotion", declarations: { "--h6-emotion": "surprised" }, description: "Wide-eyed surprised expression." },

  // Post-processing & color grading
  { className: "post-bloom", family: "post", declarations: { "--h6-post-bloom": "0.35" }, description: "Soft highlight bloom." },
  { className: "post-bloom-strong", family: "post", declarations: { "--h6-post-bloom": "0.65" }, description: "Strong cinematic highlight bloom." },
  { className: "post-vignette", family: "post", declarations: { "--h6-post-vignette": "0.35" }, description: "Cinematic edge vignette." },
  { className: "post-vignette-heavy", family: "post", declarations: { "--h6-post-vignette": "0.6" }, description: "Heavy dramatic vignette." },
  { className: "post-grain", family: "post", declarations: { "--h6-post-grain": "0.06" }, description: "Subtle deterministic film grain." },
  { className: "post-grain-heavy", family: "post", declarations: { "--h6-post-grain": "0.14" }, description: "Heavy 16mm film grain." },
  { className: "grade-none", family: "grading", declarations: { "--h6-color-grade": "none" }, description: "Neutral color grading." },
  { className: "grade-warm", family: "grading", declarations: { "--h6-color-grade": "warm" }, description: "Warm golden-amber color grade." },
  { className: "grade-cool", family: "grading", declarations: { "--h6-color-grade": "cool" }, description: "Cool cinematic teal-blue color grade." },
  { className: "grade-sepia", family: "grading", declarations: { "--h6-color-grade": "sepia" }, description: "Nostalgic sepia flashback grade." },
  { className: "grade-noir", family: "grading", declarations: { "--h6-color-grade": "noir" }, description: "High-contrast monochrome noir grade." },
  { className: "grade-vibrant", family: "grading", declarations: { "--h6-color-grade": "vibrant" }, description: "Punchy saturated anime/pop color grade." },

  // Transitions
  { className: "transition-cut", family: "transition", declarations: { "--h6-transition": "cut" }, description: "Hard editorial cut." },
  { className: "transition-fade", family: "transition", declarations: { "--h6-transition": "fade" }, description: "Fade transition." },
  { className: "transition-crossfade", family: "transition", declarations: { "--h6-transition": "crossfade" }, description: "True dual-scene cross-dissolve." },
  { className: "transition-dip-black", family: "transition", declarations: { "--h6-transition": "dip-to-black" }, description: "Dip to black between scenes." },

  // Subtitle layout & director composition guides
  { className: "subtitle-bottom", family: "subtitle", declarations: { "--h6-subtitle-position": "bottom" }, description: "Lower-third subtitle placement." },
  { className: "subtitle-top", family: "subtitle", declarations: { "--h6-subtitle-position": "top" }, description: "Top-bar subtitle placement." },
  { className: "subtitle-cinema", family: "subtitle", declarations: { "--h6-subtitle-position": "cinema" }, description: "Letterbox cinema subtitle styling." },
  { className: "guides-none", family: "guides", declarations: { "--h6-guides": "none" }, description: "Hide composition guides." },
  { className: "guides-thirds", family: "guides", declarations: { "--h6-guides": "thirds" }, description: "Overlay rule-of-thirds composition grid." },
  { className: "guides-safe", family: "guides", declarations: { "--h6-guides": "safe" }, description: "Overlay broadcast title-safe and action-safe guides." },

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
