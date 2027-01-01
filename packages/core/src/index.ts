export * from "./plugins.js";
export * from "./film.js";

// Re-export key registries, compilers, simulation, and utilities for ergonomic single-package usage
export { registerComponent, listComponents, generateAICatalogue, registerCustomElements } from "@omega/html6-components";
export { registerTheme, listThemes, resolveTheme, getTheme } from "@omega/html6-themes";
export { compileUtilitiesCss, BUILTIN_UTILITIES } from "@omega/html6-utilities";
export { desugarShorthandHtml6, isShorthandHtml6 } from "@omega/html6-compiler";
export {
  computeIRHash,
  frameToSeconds,
  migrateIR,
  parseRationalFps,
  parseTimeToFrames,
  validateSceneIR,
  type AssetLockfile,
  type SceneIR
} from "@omega/html6-ir";
export {
  evaluateFrame,
  evaluateSceneAtLocalFrame,
  computeFrameStateHash,
  bakePhysicsTrack,
  bakeMultiBodyPhysics,
  sampleBakedPhysics
} from "@omega/html6-timeline";
export { solveCameraPose, validateShotContinuity } from "@omega/html6-camera";
export {
  extractSubtitleCues,
  exportSRT,
  exportWebVTT,
  solveActorLookAt,
  solveTwoBoneFootIK,
  evaluateSecondaryMotion,
  validateLipSyncLanguage,
  retargetAnimationTracks,
  generateEnvelopeVisemesFromPCM
} from "@omega/html6-actors";
export { computeSpatialAudioParams, measureLoudness, WebAudioPreviewPlayer } from "@omega/html6-audio";
export {
  AssetResolver,
  MemoryAssetBackend,
  BrowserRelativeAssetBackend,
  auditAssetLockfile,
  contentAddressedAssetPath
} from "@omega/html6-assets";
export {
  createThreeWebGL2Adapter,
  createThreeWebGPUAdapter,
  createCanvas2DSoftwareAdapter
} from "@omega/html6-renderer-three";
