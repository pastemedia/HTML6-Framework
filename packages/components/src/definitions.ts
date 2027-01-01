export type AttributeValueType =
  | "id"
  | "idref"
  | "asset-uri"
  | "duration"
  | "fps"
  | "vec3"
  | "number"
  | "integer"
  | "enum"
  | "string"
  | "boolean"
  | "class-list";

export interface AttributeDefinition {
  type: AttributeValueType;
  required?: boolean;
  values?: readonly string[];
  default?: string | number | boolean;
  description: string;
}

export interface ComponentDefinition {
  tag: string;
  category: "root" | "structure" | "stage" | "cinematography" | "timeline" | "audio" | "post" | "overlay" | "plugin";
  description: string;
  allowsTextContent?: boolean;
  allowedParents: readonly string[];
  allowedChildren: readonly string[];
  attributes: Record<string, AttributeDefinition>;
  pluginVersion?: string;
}

const COMMON_ATTRS: Record<string, AttributeDefinition> = {
  id: { type: "id", description: "Unique element identifier within the film." },
  class: { type: "class-list", description: "HTML6 CSS utility and preset classes." },
  style: { type: "string", description: "Inline --h6-* custom property declarations." }
};

const TRANSFORM_ATTRS: Record<string, AttributeDefinition> = {
  position: { type: "vec3", default: "0 0 0", description: "World position in metres (x y z, right-handed Y-up)." },
  rotation: { type: "vec3", default: "0 0 0", description: "Euler rotation in degrees (rx ry rz)." },
  scale: { type: "vec3", default: "1 1 1", description: "Scale vector (sx sy sz)." },
  visible: { type: "boolean", default: true, description: "Initial visibility." }
};

export const BUILTIN_COMPONENTS: readonly ComponentDefinition[] = [
  {
    tag: "h6-film",
    category: "root",
    description: "Root film container defining rational FPS, output resolution, seed, theme, and quality profile.",
    allowedParents: ["body", "div", "main", "section", "document"],
    allowedChildren: ["h6-scene", "h6-transition", "h6-var", "h6-include"],
    attributes: {
      ...COMMON_ATTRS,
      id: { type: "id", required: true, description: "Film identifier." },
      fps: { type: "fps", required: true, default: "24", description: "Rational or integer FPS (e.g. 24, 25, 30000/1001)." },
      width: { type: "integer", required: true, default: 1920, description: "Output frame width in pixels." },
      height: { type: "integer", required: true, default: 1080, description: "Output frame height in pixels." },
      seed: { type: "integer", default: 42, description: "Deterministic PRNG seed." },
      theme: { type: "string", default: "semiflat", description: "Default theme pack ID." },
      quality: { type: "enum", values: ["low", "medium", "high", "auto"], default: "auto", description: "Render quality profile." },
      transparent: { type: "boolean", default: false, description: "Render with a transparent alpha channel for VP9/ProRes overlay export." },
      scroll: { type: "boolean", default: false, description: "Bind film timeline to page scroll progress (0..1) for interactive 3D landing pages." },
      bpm: { type: "number", description: "Optional musical tempo in beats per minute (enables beat duration units like 1b, 2b and beat-synced kinetic CSS vars)." },
      title: { type: "string", description: "Human-readable film title." }
    }
  },
  {
    tag: "h6-scene",
    category: "structure",
    description: "Scene container with a local clock and duration.",
    allowedParents: ["h6-film"],
    allowedChildren: [
      "h6-layer",
      "h6-camera",
      "h6-light",
      "h6-timeline",
      "h6-graphic",
      "h6-video",
      "h6-effect",
      "h6-subtitle",
      "h6-include",
      "h6-world",
      "h6-prop",
      "h6-matte",
      "h6-backdrop",
      "h6-cutout",
      "h6-actor"
    ],
    attributes: {
      ...COMMON_ATTRS,
      id: { type: "id", required: true, description: "Unique scene ID." },
      duration: { type: "duration", required: true, description: "Scene duration (e.g. 12s, 288f, 5000ms, 8b)." },
      weather: { type: "enum", values: ["clear", "rain", "snow", "dust"], description: "Deterministic scene weather particle effect." },
      grade: { type: "enum", values: ["none", "warm", "cool", "sepia", "noir", "vibrant"], description: "Post color-grading look preset." },
      "posterize-fps": { type: "number", description: "Optional stop-motion quantization frame rate for collage/cutout layers (e.g. 8 or 12)." },
      bpm: { type: "number", description: "Optional scene tempo override in beats per minute." }
    }
  },
  {
    tag: "h6-layer",
    category: "structure",
    description: "Logical spatial or overlay layer group (sky, matte, world, effects, overlay).",
    allowedParents: ["h6-scene"],
    allowedChildren: ["h6-world", "h6-prop", "h6-matte", "h6-backdrop", "h6-cutout", "h6-actor", "h6-effect", "h6-graphic", "h6-video", "h6-subtitle", "h6-include"],
    attributes: {
      ...COMMON_ATTRS,
      kind: {
        type: "enum",
        required: true,
        values: ["sky", "matte", "world", "effects", "overlay"],
        description: "Logical render layer kind."
      }
    }
  },
  {
    tag: "h6-backdrop",
    category: "stage",
    description: "Zero-asset procedural WebGL2 GLSL shader backdrop driven deterministically by frame time and film seed.",
    allowedParents: ["h6-layer", "h6-scene"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      preset: {
        type: "enum",
        required: true,
        values: ["portal", "constellation", "warp-field", "aurora", "liquid", "crt", "sunset-waves"],
        description: "Procedural GLSL shader backdrop preset."
      },
      color: { type: "string", default: "#0b1026", description: "Primary backdrop hex color." },
      accent: { type: "string", default: "#6366f1", description: "Secondary highlight/glow hex color." },
      speed: { type: "number", default: 1, description: "Deterministic animation speed multiplier." },
      intensity: { type: "number", default: 1, description: "Glow and contrast intensity multiplier [0..2]." },
      scale: { type: "number", default: 1, description: "Spatial frequency/pattern scale [0.25..4]." },
      opacity: { type: "number", default: 1, description: "Master backdrop opacity [0..1]." }
    }
  },
  {
    tag: "h6-matte",
    category: "stage",
    description: "2.5D layered matte background painting or image plane with configurable depth, parallax, and transform.",
    allowedParents: ["h6-layer", "h6-scene"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      ...TRANSFORM_ATTRS,
      src: { type: "asset-uri", required: true, description: "Matte image asset URI or local relative path." },
      depth: { type: "number", default: 25, description: "Distance behind origin along -Z in metres." },
      parallax: { type: "number", default: 0.3, description: "Parallax scroll factor [0..1]." },
      width: { type: "number", default: 36, description: "Plane width in metres." },
      height: { type: "number", default: 20, description: "Plane height in metres." }
    }
  },
  {
    tag: "h6-cutout",
    category: "stage",
    description: "Centered 2.5D collage/paper-cutout image plane with keyframable transform, opacity, drop shadow, stop-motion posterize-fps, and deterministic paper-boil jitter.",
    allowedParents: ["h6-layer", "h6-scene"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      ...TRANSFORM_ATTRS,
      src: { type: "asset-uri", required: true, description: "Transparent PNG/WebP/SVG cutout asset URI or relative path." },
      width: { type: "number", default: 3, description: "Cutout plane width in metres." },
      height: { type: "number", default: 3, description: "Cutout plane height in metres." },
      parallax: { type: "number", default: 0, description: "Optional camera parallax factor [0..1] (0 stays locked in 3D space)." },
      "posterize-fps": { type: "number", description: "Optional stop-motion step cadence in FPS (e.g. 8 or 12)." },
      boil: { type: "number", default: 0, description: "Deterministic paper-cutout micro-jitter amplitude [0..1] stepped at posterize-fps." },
      shadow: { type: "boolean", default: true, description: "Render a layered paper drop-shadow plane slightly behind the cutout." }
    }
  },
  {
    tag: "h6-world",
    category: "stage",
    description: "Environment / stage glTF asset instance.",
    allowedParents: ["h6-layer", "h6-scene"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      ...TRANSFORM_ATTRS,
      src: { type: "asset-uri", required: true, description: "Asset URI (asset:name@version) or local relative path." }
    }
  },
  {
    tag: "h6-prop",
    category: "stage",
    description: "Reusable 3D prop glTF asset instance with optional deterministic baked rigid-body physics.",
    allowedParents: ["h6-layer", "h6-scene"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      ...TRANSFORM_ATTRS,
      src: { type: "asset-uri", required: true, description: "Asset URI or local relative path." },
      physics: { type: "enum", values: ["static", "dynamic"], default: "static", description: "Deterministic rigid-body physics mode." },
      mass: { type: "number", default: 1, description: "Rigid-body mass in kg." },
      restitution: { type: "number", default: 0.45, description: "Bounce restitution [0..1]." },
      velocity: { type: "vec3", default: "0 0 0", description: "Initial linear velocity (m/s)." },
      "ground-y": { type: "number", default: 0, description: "Ground collision plane height in metres." }
    }
  },
  {
    tag: "h6-actor",
    category: "stage",
    description: "Rigged character actor with skeletal clips, look-at aiming, and facial morph channels.",
    allowedParents: ["h6-layer", "h6-scene"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      ...TRANSFORM_ATTRS,
      id: { type: "id", required: true, description: "Unique actor ID." },
      src: { type: "asset-uri", required: true, description: "Actor GLB asset URI or relative path." },
      costume: { type: "string", description: "Optional costume variant name." },
      emotion: { type: "string", description: "Initial facial emotion preset." },
      "look-at": { type: "idref", description: "Optional target actor/prop ID for automatic head look-at." }
    }
  },
  {
    tag: "h6-camera",
    category: "cinematography",
    description: "Virtual camera with 36 mm filmback solver, lens, target, and framing preset.",
    allowedParents: ["h6-scene"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      id: { type: "id", required: true, description: "Unique camera ID." },
      target: { type: "idref", description: "Primary subject actor/prop ID." },
      "secondary-target": { type: "idref", description: "Secondary subject ID for two-shot or over-shoulder framing." },
      position: { type: "vec3", description: "Explicit camera position override (metres)." },
      "look-at": { type: "vec3", description: "Explicit camera look-at point override (metres)." },
      lens: { type: "number", default: 50, description: "Focal length in millimetres." },
      "sensor-width": { type: "number", default: 36, description: "Horizontal filmback width in mm (default 36)." },
      near: { type: "number", default: 0.1, description: "Near clip plane in metres." },
      far: { type: "number", default: 500, description: "Far clip plane in metres." },
      framing: {
        type: "enum",
        values: ["wide", "medium", "close-up", "extreme-close-up", "over-shoulder", "two-shot", "establishing", "custom"],
        description: "Cinematography framing preset."
      }
    }
  },
  {
    tag: "h6-light",
    category: "cinematography",
    description: "Scene lighting preset or explicit light source.",
    allowedParents: ["h6-scene"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      type: {
        type: "enum",
        values: ["dawn", "noon", "golden-hour", "dusk", "studio", "moonlight", "neon", "noir", "overcast", "directional", "point", "spot", "ambient"],
        description: "Light preset or emitter type."
      },
      color: { type: "string", description: "Hex color (e.g. #ffd7a8)." },
      intensity: { type: "number", description: "Light intensity multiplier." },
      position: { type: "vec3", description: "Light position in metres." },
      shadow: { type: "boolean", default: true, description: "Whether this light casts shadows." }
    }
  },
  {
    tag: "h6-timeline",
    category: "timeline",
    description: "Deterministic container for scene shots, actions, keyframes, dialogue, and audio tracks.",
    allowedParents: ["h6-scene"],
    allowedChildren: ["h6-shot", "h6-action", "h6-keyframe", "h6-dialogue", "h6-music", "h6-sound", "h6-effect", "h6-graphic", "h6-video"],
    attributes: {
      ...COMMON_ATTRS
    }
  },
  {
    tag: "h6-keyframe",
    category: "timeline",
    description: "Explicit property keyframe for transform, opacity, focal length, or light intensity with step/linear/cubic/bezier interpolation.",
    allowedParents: ["h6-timeline"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      target: { type: "idref", required: true, description: "Target object, camera, or light ID." },
      property: {
        type: "enum",
        required: true,
        values: ["position", "rotation", "scale", "opacity", "focalLength", "lightIntensity"],
        description: "Animated property name."
      },
      at: { type: "duration", required: true, description: "Keyframe timestamp (e.g. 2.5s, 60f)." },
      value: { type: "string", required: true, description: "Scalar or vec3 value (e.g. '1 0 -2' or '85')." },
      easing: { type: "enum", values: ["step", "linear", "cubic", "spring"], default: "cubic", description: "Interpolation mode to next keyframe." },
      bezier: { type: "string", description: "Optional cubic-bezier control points 'x1 y1 x2 y2'." }
    }
  },
  {
    tag: "h6-shot",
    category: "timeline",
    description: "Camera selection and motion span on the scene timeline (half-open [start, end)).",
    allowedParents: ["h6-timeline"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      camera: { type: "idref", required: true, description: "Camera ID to activate." },
      start: { type: "duration", required: true, description: "Shot start time." },
      end: { type: "duration", required: true, description: "Shot end time (exclusive)." },
      motion: {
        type: "enum",
        values: ["static", "dolly-in", "dolly-out", "orbit", "pan-left", "pan-right", "crane-up", "crane-down", "tracking", "rack-focus", "handheld"],
        description: "Camera motion preset."
      },
      priority: { type: "integer", default: 0, description: "Explicit priority for overlapping shots." },
      "director-override": { type: "boolean", default: false, description: "Bypass continuity warnings explicitly." }
    }
  },
  {
    tag: "h6-action",
    category: "timeline",
    description: "Skeletal clip, transform, look-at, or facial emotion evaluation span on an actor or prop.",
    allowedParents: ["h6-timeline"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      target: { type: "idref", required: true, description: "Target actor or prop ID." },
      clip: { type: "string", required: true, description: "Animation clip name (e.g. walk, idle, wave)." },
      start: { type: "duration", required: true, description: "Action start time." },
      end: { type: "duration", required: true, description: "Action end time (exclusive)." },
      speed: { type: "number", default: 1, description: "Playback speed multiplier." },
      loop: { type: "enum", values: ["once", "repeat", "pingpong"], default: "repeat", description: "Clip looping mode." },
      "blend-in": { type: "duration", default: "0s", description: "Cross-fade blend-in duration." },
      "blend-out": { type: "duration", default: "0s", description: "Cross-fade blend-out duration." },
      additive: { type: "boolean", default: false, description: "Apply as additive layer." },
      priority: { type: "integer", default: 0, description: "Explicit track priority." },
      emotion: { type: "string", description: "Facial emotion preset during action." },
      "look-at": { type: "idref", description: "Optional target actor/prop ID for head aim during action." },
      "move-to": { type: "vec3", description: "Optional destination position in metres." },
      "rotate-to": { type: "vec3", description: "Optional destination Euler rotation in degrees." },
      easing: { type: "enum", values: ["step", "linear", "cubic", "spring"], default: "cubic", description: "Interpolation mode." }
    }
  },
  {
    tag: "h6-dialogue",
    category: "audio",
    description: "Actor spoken dialogue with audio stem, optional viseme timing file, spatial panning, and subtitle text.",
    allowsTextContent: true,
    allowedParents: ["h6-timeline"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      actor: { type: "idref", required: true, description: "Speaking actor ID." },
      start: { type: "duration", required: true, description: "Dialogue start time." },
      end: { type: "duration", description: "Optional explicit end time." },
      duration: { type: "duration", description: "Optional duration if end is omitted." },
      src: { type: "asset-uri", required: true, description: "Audio asset URI or path." },
      lang: { type: "string", default: "en", description: "BCP-47 language tag (e.g. en, mni, bn, hi)." },
      visemes: { type: "asset-uri", description: "Optional explicit phoneme/viseme timing asset URI." },
      gain: { type: "number", default: 0, description: "Gain in dB." },
      spatial: { type: "boolean", default: false, description: "Compute 3D stereo pan and attenuation from actor & camera positions." }
    }
  },
  {
    tag: "h6-music",
    category: "audio",
    description: "Music bus audio track.",
    allowedParents: ["h6-timeline"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      src: { type: "asset-uri", required: true, description: "Music audio asset URI." },
      start: { type: "duration", required: true, description: "Track start time." },
      end: { type: "duration", description: "Optional explicit end time." },
      gain: { type: "number", default: -8, description: "Gain in dB." },
      "fade-in": { type: "duration", default: "0.5s", description: "Fade-in duration." },
      "fade-out": { type: "duration", default: "0.5s", description: "Fade-out duration." },
      loop: { type: "boolean", default: false, description: "Loop audio to fill range." }
    }
  },
  {
    tag: "h6-sound",
    category: "audio",
    description: "Sound effects or ambience audio track with optional 3D spatial positioning.",
    allowedParents: ["h6-timeline"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      src: { type: "asset-uri", required: true, description: "Sound asset URI." },
      start: { type: "duration", required: true, description: "Sound start time." },
      end: { type: "duration", description: "Optional explicit end time." },
      bus: { type: "enum", values: ["effects", "ambience"], default: "effects", description: "Audio mixer bus." },
      gain: { type: "number", default: -3, description: "Gain in dB." },
      pan: { type: "number", default: 0, description: "Stereo pan (-1 left to +1 right)." },
      spatial: { type: "boolean", default: false, description: "Enable 3D spatial audio attenuation." },
      source: { type: "idref", description: "Optional stage object ID acting as 3D sound emitter." },
      "fade-in": { type: "duration", default: "0s", description: "Fade-in duration." },
      "fade-out": { type: "duration", default: "0s", description: "Fade-out duration." },
      loop: { type: "boolean", default: false, description: "Loop audio." }
    }
  },
  {
    tag: "h6-transition",
    category: "structure",
    description: "Edit transition between adjacent scenes.",
    allowedParents: ["h6-film"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      type: {
        type: "enum",
        required: true,
        values: [
          "cut",
          "fade",
          "crossfade",
          "dip-to-black",
          "wipe-left",
          "wipe-right",
          "radial-wipe",
          "zoom-blur",
          "glitch",
          "displacement"
        ],
        description: "Transition type (cut, fade, crossfade, dip-to-black, or GPU shader wipe/radial/zoom-blur/glitch/displacement)."
      },
      duration: { type: "duration", required: true, description: "Transition duration." },
      from: { type: "idref", description: "Optional explicit source scene ID." },
      to: { type: "idref", description: "Optional explicit destination scene ID." }
    }
  },
  {
    tag: "h6-effect",
    category: "post",
    description: "Registered visual, VFX, or kinetic motion-graphics effect (bloom, vignette, film-grain, paper-texture, paper-boil, motion-blur, beat-flash, fireworks, confetti, lens-flare, title, letterbox).",
    allowedParents: ["h6-scene", "h6-layer", "h6-timeline"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      type: { type: "string", required: true, description: "Effect type (e.g. bloom, vignette, film-grain, paper-texture, paper-boil, motion-blur, beat-flash, fireworks, confetti, lens-flare, title, letterbox)." },
      start: { type: "duration", default: "0s", description: "Effect start time." },
      end: { type: "duration", description: "Effect end time." },
      intensity: { type: "number", default: 0.5, description: "Normalized intensity [0..2]." },
      "posterize-fps": { type: "number", description: "Optional stop-motion step cadence in FPS for collage effects (e.g. 8 or 12)." },
      bpm: { type: "number", description: "Optional tempo in BPM for beat-synced effects (e.g. beat-flash)." },
      angle: { type: "number", default: 0, description: "Directional angle in degrees for motion-blur streaks (0=horizontal, 90=vertical)." },
      text: { type: "string", description: "Optional kinetic motion-graphics headline text (for type=title)." },
      subtext: { type: "string", description: "Optional secondary tagline text (for type=title)." },
      color: { type: "string", description: "Optional primary accent hex color (e.g. #ffd166)." },
      lang: { type: "string", default: "en", description: "Language/script hint for kinetic typography." },
      position: { type: "enum", values: ["center", "top", "bottom"], default: "center", description: "Vertical placement for kinetic motion-graphics titles." }
    }
  },
  {
    tag: "h6-subtitle",
    category: "overlay",
    description: "Text overlay binding displaying scene dialogue or explicit subtitle tracks.",
    allowedParents: ["h6-layer", "h6-scene"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      track: { type: "string", description: "Optional external subtitle track URI." },
      lang: { type: "string", default: "en", description: "Language filter or display language." },
      position: { type: "enum", values: ["bottom", "top", "cinema"], default: "bottom", description: "Overlay placement." }
    }
  },
  {
    tag: "h6-graphic",
    category: "overlay",
    description: "Sandboxed declarative HTML/CSS/SVG motion-graphics overlay driven by frame-accurate --h6-t [0..1] progress (zero untrusted JS).",
    allowsTextContent: true,
    allowedParents: ["h6-layer", "h6-scene", "h6-timeline"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      start: { type: "duration", default: "0s", description: "Graphic start time." },
      end: { type: "duration", description: "Graphic end time." },
      preset: {
        type: "enum",
        values: [
          "custom",
          "glass-card",
          "lower-third",
          "badge",
          "stat-counter",
          "countdown-hud",
          "split-text",
          "kinetic-slam",
          "kinetic-roll",
          "kinetic-whip",
          "browser-mockup",
          "comparison-cards",
          "step-flow",
          "mascot",
          "map-route",
          "glass-sheet",
          "chat-thread",
          "layer-stack",
          "hierarchy-tree",
          "blueprint-callout"
        ],
        default: "custom",
        description: "Built-in motion graphics, kinetic typography, 2D/structure explainer, Apple-style UI/Maps, or chat-thread preset, or custom HTML/SVG."
      },
      title: { type: "string", description: "Primary title text for built-in presets (separate items/beats with '|')." },
      subtitle: { type: "string", description: "Secondary subtitle/label for built-in presets (separate card labels with '|')." },
      accent: { type: "string", description: "Primary accent hex color (e.g. #ffd166)." },
      bg: { type: "string", description: "Optional full-bleed background color for kinetic/explainer presets." },
      color: { type: "string", description: "Optional primary foreground text color (e.g. #ffffff)." },
      pose: {
        type: "enum",
        values: ["idle", "wave", "point", "talk"],
        default: "wave",
        description: "Articulated pose for the built-in 2D flat-vector mascot puppet preset."
      },
      highlight: { type: "integer", description: "Zero-based index of the highlighted card or active step (for comparison-cards / step-flow)." },
      "invert-on-beat": { type: "boolean", default: false, description: "Flip background and foreground colors on each kinetic beat or word slam." },
      "motion-blur": { type: "number", default: 0.45, description: "Velocity-driven directional motion-blur amount [0..1] for kinetic presets." },
      fullbleed: { type: "boolean", default: false, description: "Render custom HTML/CSS at full 100%x100% frame size with zero automatic fade/slide wrapper." },
      bpm: { type: "number", description: "Optional tempo in BPM for beat-synced CSS vars (--h6-beat, --h6-beat-phase, --h6-beat-pulse)." },
      split: { type: "enum", values: ["word", "char"], default: "word", description: "Token granularity for split-text kinetic reveal." },
      stagger: { type: "number", default: 0.08, description: "Per-word or per-character stagger delay in seconds (for split-text / kinetic presets)." },
      from: { type: "number", default: 0, description: "Animated counter start value (for stat-counter)." },
      to: { type: "number", default: 100, description: "Animated counter end value (for stat-counter)." },
      unit: { type: "string", description: "Optional suffix/unit for stat-counter (e.g. %, +, K)." },
      lang: { type: "string", default: "en", description: "Language/script hint." },
      position: { type: "enum", values: ["center", "top", "bottom", "top-left", "top-right", "bottom-left", "bottom-right"], default: "center", description: "Placement inside the 80% title-safe area." },
      "font-family": { type: "string", description: "Optional custom font family name for @font-face or typography." },
      "font-src": { type: "asset-uri", description: "Optional local/locked font asset (woff2/ttf/otf) embedded as a base64 @font-face data URI." },
      "posterize-fps": { type: "number", description: "Optional stop-motion step cadence in FPS for this graphic layer (e.g. 8 or 12)." },
      opacity: { type: "number", default: 1, description: "Master opacity [0..1]." }
    }
  },
  {
    tag: "h6-video",
    category: "overlay",
    description: "Declarative character or footage compositing layer supporting transparent VP9/ProRes alpha and green/blue-screen chroma-keying.",
    allowedParents: ["h6-layer", "h6-scene", "h6-timeline"],
    allowedChildren: [],
    attributes: {
      ...COMMON_ATTRS,
      src: { type: "asset-uri", required: true, description: "Local or locked video asset URI (e.g. asset:character@1 or clips/character.webm)." },
      start: { type: "duration", default: "0s", description: "Start time in scene." },
      end: { type: "duration", description: "End time in scene (defaults to scene duration)." },
      "trim-start": { type: "duration", default: "0s", description: "Source video trim offset." },
      loop: { type: "boolean", default: false, description: "Loop video clip if shorter than [start, end)." },
      "playback-rate": { type: "number", default: 1, description: "Deterministic playback speed multiplier." },
      layer: { type: "enum", values: ["background", "midground", "foreground"], default: "midground", description: "Compositing depth slot relative to 3D stage and foreground VFX/graphics." },
      fit: { type: "enum", values: ["contain", "cover", "fill"], default: "contain", description: "Aspect-ratio fit mode inside the frame." },
      x: { type: "number", default: 0.5, description: "Normalized horizontal center [0..1]." },
      y: { type: "number", default: 0.5, description: "Normalized vertical center [0..1]." },
      scale: { type: "number", default: 1, description: "Uniform scale multiplier." },
      opacity: { type: "number", default: 1, description: "Master opacity [0..1]." },
      alpha: { type: "boolean", default: true, description: "Preserve source alpha channel (for VP9 alpha WebM / ProRes 4444)." },
      "chroma-key": { type: "string", description: "Optional chroma-key hex color to key out (e.g. #00ff00 for green screen)." },
      "chroma-similarity": { type: "number", default: 0.34, description: "Chroma-key color distance threshold [0..1]." },
      "chroma-smoothness": { type: "number", default: 0.12, description: "Chroma-key edge feathering width [0..1]." },
      "chroma-spill": { type: "number", default: 0.35, description: "Green/blue spill suppression strength [0..1]." }
    }
  },
  {
    tag: "h6-var",
    category: "structure",
    description: "Declares an editable template variable default ({{name}}) overridable via SDK or CLI --var.",
    allowedParents: ["h6-film", "h6-scene"],
    allowedChildren: [],
    attributes: {
      name: { type: "string", required: true, description: "Variable identifier referenced as {{name}}." },
      value: { type: "string", required: true, description: "Default variable value." }
    }
  },
  {
    tag: "h6-include",
    category: "structure",
    description: "Mounts a reusable local sub-composition HTML fragment with optional var-* overrides.",
    allowedParents: ["h6-film", "h6-scene", "h6-layer", "h6-timeline"],
    allowedChildren: [],
    attributes: {
      src: { type: "string", required: true, description: "Relative local path to sub-composition HTML file." }
    }
  }
];
