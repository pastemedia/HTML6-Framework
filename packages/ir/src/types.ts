export type Vec3 = readonly [number, number, number];

export interface RationalFps {
  readonly num: number;
  readonly den: number;
}

export interface SourceLocation {
  file?: string;
  line: number;
  column: number;
  endLine?: number;
  endColumn?: number;
}

export type DiagnosticSeverity = "error" | "warning" | "info";

export interface Diagnostic {
  code: string;
  severity: DiagnosticSeverity;
  message: string;
  path?: string;
  location?: SourceLocation;
  suggestion?: string;
}

export type QualityProfile = "low" | "medium" | "high" | "auto";
export type LayerKind = "sky" | "matte" | "world" | "effects" | "overlay";
export type CameraFraming =
  | "wide"
  | "medium"
  | "close-up"
  | "extreme-close-up"
  | "over-shoulder"
  | "two-shot"
  | "establishing"
  | "custom";
export type CameraMotion =
  | "static"
  | "dolly-in"
  | "dolly-out"
  | "orbit"
  | "pan-left"
  | "pan-right"
  | "crane-up"
  | "crane-down"
  | "tracking"
  | "rack-focus"
  | "handheld";
export type LightPreset =
  | "dawn"
  | "noon"
  | "golden-hour"
  | "dusk"
  | "studio"
  | "moonlight"
  | "neon"
  | "noir"
  | "overcast"
  | "directional"
  | "point"
  | "spot"
  | "ambient";
export type WeatherType = "clear" | "rain" | "snow" | "dust";
export type BackdropPreset =
  | "portal"
  | "constellation"
  | "warp-field"
  | "aurora"
  | "liquid"
  | "crt"
  | "sunset-waves";
export type MaterialPreset = "glass" | "holographic" | "chrome" | "halftone" | "wireframe-glow";
export type ColorGradePreset = "none" | "warm" | "cool" | "sepia" | "noir" | "vibrant";
export type TransitionType =
  | "cut"
  | "fade"
  | "crossfade"
  | "dip-to-black"
  | "wipe-left"
  | "wipe-right"
  | "radial-wipe"
  | "zoom-blur"
  | "glitch"
  | "displacement";
export type AudioBus = "dialogue" | "music" | "effects" | "ambience";
export type InterpolationMode = "step" | "linear" | "cubic" | "spring";
export type LoopMode = "once" | "repeat" | "pingpong";

export interface ResolvedStyles {
  [property: `--h6-${string}`]: string;
}

export interface TransformIR {
  position: Vec3;
  rotation: Vec3; // degrees [rx, ry, rz]
  scale: Vec3;
  visible: boolean;
}

export interface AssetReferenceIR {
  uri: string;
  kind: "model" | "actor" | "audio" | "matte" | "texture" | "visemes" | "video" | "font";
  usedBy: string[];
}

export interface WorldNodeIR {
  kind: "world";
  id: string;
  src: string;
  transform: TransformIR;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface PhysicsBodyIR {
  mode: "static" | "dynamic";
  mass: number;
  restitution: number;
  linearDamping: number;
  velocity?: Vec3;
  groundY: number;
  radius: number;
}

export interface PropNodeIR {
  kind: "prop";
  id: string;
  src: string;
  transform: TransformIR;
  physics?: PhysicsBodyIR;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface ActorNodeIR {
  kind: "actor";
  id: string;
  src: string;
  transform: TransformIR;
  costume?: string;
  emotion?: string;
  lookAtTarget?: string;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface MatteNodeIR {
  kind: "matte";
  id: string;
  src: string;
  depth: number;
  parallax?: number;
  width?: number;
  height?: number;
  transform?: TransformIR;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface CutoutNodeIR {
  kind: "cutout";
  id: string;
  src: string;
  transform: TransformIR;
  width: number;
  height: number;
  parallax?: number;
  posterizeFps?: number;
  boil?: number;
  shadow?: boolean;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export type LayerItemIR = WorldNodeIR | PropNodeIR | ActorNodeIR | MatteNodeIR | CutoutNodeIR;

export interface LayerIR {
  id: string;
  kind: LayerKind;
  items: LayerItemIR[];
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface CameraIR {
  id: string;
  target?: string;
  secondaryTarget?: string;
  position?: Vec3;
  lookAt?: Vec3;
  focalLengthMm: number;
  sensorWidthMm: number;
  near: number;
  far: number;
  framing: CameraFraming;
  motion: CameraMotion;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface LightIR {
  id: string;
  preset: LightPreset;
  color: string;
  intensity: number;
  position?: Vec3;
  castShadow: boolean;
  shadowSoftness: number;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface ShotIR {
  id: string;
  camera: string;
  startFrame: number; // inclusive
  endFrame: number; // exclusive (half-open)
  motion: CameraMotion;
  framing?: CameraFraming;
  focalLengthMm?: number;
  priority: number;
  directorOverride?: boolean;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface ActionIR {
  id: string;
  target: string;
  clip: string;
  startFrame: number;
  endFrame: number;
  speed: number;
  loop: LoopMode;
  blendInFrames: number;
  blendOutFrames: number;
  additive: boolean;
  priority: number;
  emotion?: string;
  lookAtTarget?: string;
  moveTo?: Vec3;
  rotateTo?: Vec3;
  interpolation: InterpolationMode;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export type KeyframeProperty =
  | "position"
  | "rotation"
  | "scale"
  | "opacity"
  | "focalLength"
  | "lightIntensity";

export interface KeyframeIR {
  id: string;
  target: string;
  property: KeyframeProperty;
  frame: number;
  value: number | Vec3;
  interpolation: InterpolationMode;
  bezier?: readonly [number, number, number, number];
  location?: SourceLocation;
}

export interface DialogueIR {
  id: string;
  actor: string;
  startFrame: number;
  endFrame: number;
  src: string;
  text: string;
  lang: string;
  visemesSrc?: string;
  gainDb: number;
  spatial?: boolean;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface AudioClipIR {
  id: string;
  bus: AudioBus;
  src: string;
  startFrame: number;
  endFrame: number;
  gainDb: number;
  fadeInFrames: number;
  fadeOutFrames: number;
  loop: boolean;
  pan: number; // -1..1
  spatial?: boolean;
  sourceObjectId?: string;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface EffectIR {
  id: string;
  type: string;
  startFrame: number;
  endFrame: number;
  intensity: number;
  params: Record<string, string | number | boolean>;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface GraphicIR {
  id: string;
  startFrame: number;
  endFrame: number;
  preset: string;
  html: string;
  css?: string;
  fontFamily?: string;
  fontSrc?: string;
  imageAssets?: string[];
  posterizeFps?: number;
  fullbleed?: boolean;
  bpm?: number;
  props: Record<string, string | number | boolean>;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export type VideoCompositeLayer = "background" | "midground" | "foreground";
export type VideoFitMode = "contain" | "cover" | "fill";

export interface VideoLayerIR {
  id: string;
  src: string;
  startFrame: number;
  endFrame: number;
  trimStartSeconds: number;
  loop: boolean;
  playbackRate: number;
  layer: VideoCompositeLayer;
  fit: VideoFitMode;
  x: number;
  y: number;
  scale: number;
  opacity: number;
  alpha: boolean;
  chromaKey?: string;
  chromaSimilarity?: number;
  chromaSmoothness?: number;
  chromaSpill?: number;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface BackdropIR {
  id: string;
  preset: BackdropPreset;
  color: string;
  accent: string;
  speed: number;
  intensity: number;
  scale: number;
  opacity: number;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface SubtitleIR {
  id: string;
  track?: string;
  lang: string;
  position: "bottom" | "top" | "cinema";
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface TransitionIR {
  id: string;
  fromScene: string;
  toScene: string;
  type: TransitionType;
  durationFrames: number;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface SceneTimelineIR {
  shots: ShotIR[];
  actions: ActionIR[];
  dialogues: DialogueIR[];
  audio: AudioClipIR[];
  keyframes?: KeyframeIR[];
}

export interface SceneNodeIR {
  id: string;
  startFrame: number;
  endFrame: number;
  durationFrames: number;
  layers: LayerIR[];
  cameras: CameraIR[];
  lights: LightIR[];
  timeline: SceneTimelineIR;
  effects: EffectIR[];
  graphics?: GraphicIR[];
  videos?: VideoLayerIR[];
  backdrop?: BackdropIR;
  subtitles: SubtitleIR[];
  weather?: WeatherType;
  colorGrade?: ColorGradePreset;
  posterizeFps?: number;
  bpm?: number;
  styles: ResolvedStyles;
  location?: SourceLocation;
}

export interface SceneIR {
  irVersion: "0.1.0";
  film: {
    id: string;
    fps: RationalFps;
    width: number;
    height: number;
    seed: number;
    theme: string;
    quality: QualityProfile;
    totalFrames: number;
    transparent?: boolean;
    scroll?: boolean;
    bpm?: number;
    variables?: Record<string, string>;
    styles?: ResolvedStyles;
    location?: SourceLocation;
  };
  scenes: SceneNodeIR[];
  transitions: TransitionIR[];
  assets: AssetReferenceIR[];
  metadata: {
    compilerVersion: string;
    irHash?: string;
  };
}

export interface AABB {
  min: Vec3;
  max: Vec3;
}

export interface AssetLockEntry {
  id: string;
  version: string;
  kind: "model" | "actor" | "audio" | "matte" | "texture" | "visemes" | "manifest";
  path: string;
  sha256: string;
  size: number;
  dependencies?: string[];
  thumbnail?: string;
  author?: string;
  license: string;
  compatibleThemes?: string[];
  rigProfile?: string;
  materialProfile?: string;
  bounds?: AABB;
  provenance?: string;
}

export interface AssetLockfile {
  schemaVersion: "0.1.0";
  assets: Record<string, AssetLockEntry>;
}

export interface ActorManifest {
  id: string;
  version: string;
  rig: string;
  skeleton: {
    profile: "humanoid-v1" | "custom";
    bones: Record<string, string>;
  };
  clips: Array<{
    name: string;
    duration: number;
    loop?: boolean;
  }>;
  morphTargets: string[];
  voice?: {
    id: string;
    supportedLanguages: string[];
  };
  costumes?: string[];
  scale: number;
  bounds: AABB;
  license: string;
}

export interface AivManifest {
  aivVersion: "0.1.0-provisional";
  runtimeVersion: string;
  filmId: string;
  title?: string;
  entryHtml: "film.html";
  entryCss?: string;
  entryJs?: string;
  irPath: "scene.ir.json";
  lockfilePath: "assets.lock.json";
  previewPath?: string;
  trustedScript: boolean;
  rendererRequirements: {
    minBackend: "canvas2d" | "webgl2" | "webgpu";
    minVramMB?: number;
    themes?: string[];
  };
  files: Record<string, { sha256: string; size: number }>;
}
