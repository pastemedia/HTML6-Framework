export * from "./plugins.js";
export * from "./film.js";

// Re-export key registries & utilities for ergonomic single-package usage
export { registerComponent, listComponents, generateAICatalogue, registerCustomElements } from "@omega/html6-components";
export { registerTheme, listThemes, resolveTheme, getTheme } from "@omega/html6-themes";
export { compileUtilitiesCss, BUILTIN_UTILITIES } from "@omega/html6-utilities";
export { computeIRHash, frameToSeconds, parseRationalFps, parseTimeToFrames, validateSceneIR, type AssetLockfile, type SceneIR } from "@omega/html6-ir";
export { evaluateFrame, computeFrameStateHash } from "@omega/html6-timeline";
export { solveCameraPose, validateShotContinuity } from "@omega/html6-camera";
export { AssetResolver, MemoryAssetBackend, BrowserRelativeAssetBackend } from "@omega/html6-assets";
export { createThreeWebGL2Adapter } from "@omega/html6-renderer-three";
