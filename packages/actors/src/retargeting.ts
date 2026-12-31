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
