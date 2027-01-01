import { validateActorManifest, type ActorManifest, type Diagnostic } from "@omega/html6-ir";

export const STANDARD_HUMANOID_BONES = [
  "Hips",
  "Spine",
  "Chest",
  "Neck",
  "Head",
  "LeftUpperArm",
  "LeftLowerArm",
  "LeftHand",
  "RightUpperArm",
  "RightLowerArm",
  "RightHand",
  "LeftUpperLeg",
  "LeftLowerLeg",
  "LeftFoot",
  "RightUpperLeg",
  "RightLowerLeg",
  "RightFoot"
] as const;

export type StandardHumanoidBone = (typeof STANDARD_HUMANOID_BONES)[number];

export interface RetargetingMap {
  profile: "humanoid-v1" | "custom";
  sourceToTarget: Record<string, string>;
  missingStandardBones: StandardHumanoidBone[];
}

export function checkActorManifest(raw: unknown): { valid: boolean; diagnostics: Diagnostic[]; manifest?: ActorManifest } {
  const res = validateActorManifest(raw);
  return {
    valid: res.valid,
    diagnostics: res.diagnostics,
    ...(res.value ? { manifest: res.value } : {})
  };
}

/**
 * Builds a normalized humanoid bone retargeting map from a source actor manifest
 * onto a target actor manifest.
 */
export function buildRetargetingMap(source: ActorManifest, target: ActorManifest): RetargetingMap {
  const sourceToTarget: Record<string, string> = {};
  const missingStandardBones: StandardHumanoidBone[] = [];

  for (const stdBone of STANDARD_HUMANOID_BONES) {
    const srcName = source.skeleton.bones[stdBone];
    const dstName = target.skeleton.bones[stdBone];
    if (srcName && dstName) {
      sourceToTarget[srcName] = dstName;
    } else if (source.skeleton.profile === "humanoid-v1" && target.skeleton.profile === "humanoid-v1") {
      missingStandardBones.push(stdBone);
    }
  }

  return {
    profile: source.skeleton.profile === "humanoid-v1" && target.skeleton.profile === "humanoid-v1" ? "humanoid-v1" : "custom",
    sourceToTarget,
    missingStandardBones
  };
}

export interface RetargetableTrack {
  name: string;
}

/**
 * Remaps a GLTF/Three.js keyframe track name (e.g. "MixamoHips.quaternion") to the target
 * actor's bone name (e.g. "Hips.quaternion") using a normalized humanoid RetargetingMap.
 */
export function retargetTrackName(trackName: string, map: RetargetingMap): string {
  const dot = trackName.indexOf(".");
  if (dot <= 0) return trackName;
  const bone = trackName.slice(0, dot);
  const prop = trackName.slice(dot);
  const mapped = map.sourceToTarget[bone];
  return mapped ? `${mapped}${prop}` : trackName;
}

/**
 * Retargets an array of animation tracks in place (returning mapped count).
 */
export function retargetAnimationTracks<T extends RetargetableTrack>(
  tracks: readonly T[],
  map: RetargetingMap
): { tracks: T[]; retargetedCount: number } {
  let retargetedCount = 0;
  const out = tracks.map((t) => {
    const nextName = retargetTrackName(t.name, map);
    if (nextName !== t.name) {
      retargetedCount++;
      return { ...t, name: nextName };
    }
    return t;
  });
  return { tracks: out, retargetedCount };
}
