import type { Vec3 } from "@omega/html6-ir";

export interface TwoBoneFootIKResult {
  hipPitchRad: number;
  kneeBendRad: number;
  clampedFootPosition: Vec3;
  grounded: boolean;
}

/**
 * Analytical 2-bone Law-of-Cosines Foot IK solver (Spec §8 Phase-7).
 * Clamps a foot target above `groundY` and computes deterministic hip/knee bend angles
 * so walking/standing characters stay planted cleanly without penetrating the terrain.
 */
export function solveTwoBoneFootIK(
  hipPosition: Vec3,
  footTarget: Vec3,
  upperLegLength: number,
  lowerLegLength: number,
  groundY = 0
): TwoBoneFootIKResult {
  const grounded = footTarget[1] <= groundY + 0.02;
  const clampedY = Math.max(groundY, footTarget[1]);
  const clampedFootPosition: Vec3 = [footTarget[0], clampedY, footTarget[2]];

  const dx = clampedFootPosition[0] - hipPosition[0];
  const dy = clampedFootPosition[1] - hipPosition[1];
  const dz = clampedFootPosition[2] - hipPosition[2];
  const rawDist = Math.sqrt(dx * dx + dy * dy + dz * dz);

  const l1 = Math.max(0.05, upperLegLength);
  const l2 = Math.max(0.05, lowerLegLength);
  const minReach = Math.abs(l1 - l2) + 1e-4;
  const maxReach = l1 + l2 - 1e-4;
  const d = Math.max(minReach, Math.min(maxReach, rawDist));

  // Law of cosines for knee interior angle and hip offset angle
  const cosKnee = Math.max(-1, Math.min(1, (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2)));
  const kneeInterior = Math.acos(cosKnee);
  const kneeBendRad = Math.max(0, Math.PI - kneeInterior);

  const cosHipOffset = Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d)));
  const hipOffset = Math.acos(cosHipOffset);
  const basePitch = Math.atan2(dz, -dy || 1e-4);
  const hipPitchRad = basePitch - hipOffset;

  return {
    hipPitchRad: Number(hipPitchRad.toFixed(6)),
    kneeBendRad: Number(kneeBendRad.toFixed(6)),
    clampedFootPosition,
    grounded
  };
}

export interface SecondaryMotionPose {
  pitchRad: number;
  rollRad: number;
  yawRad: number;
}

/**
 * Deterministic analytical secondary motion (hair/cloth/cape sway) evaluated directly from
 * frame timestamp, seed, and motion velocity so forward and backward seeks are bit-identical.
 */
export function evaluateSecondaryMotion(
  timeSeconds: number,
  seed: number,
  velocity: Vec3 = [0, 0, 0],
  stiffness = 3.2,
  damping = 0.25
): SecondaryMotionPose {
  const phase = (seed % 997) * 0.137;
  const speed = Math.sqrt(velocity[0] * velocity[0] + velocity[2] * velocity[2]);
  const amp = (0.045 + Math.min(0.28, speed * 0.12)) / (1 + damping);
  const omega = Math.max(0.5, stiffness);

  const pitchRad =
    -Math.min(0.35, speed * 0.15) + Math.sin(timeSeconds * omega + phase) * amp;
  const rollRad =
    Math.cos(timeSeconds * omega * 0.85 + phase * 1.3) * amp * 0.8 +
    Math.max(-0.2, Math.min(0.2, -velocity[0] * 0.08));
  const yawRad = Math.sin(timeSeconds * omega * 0.6 + phase * 0.7) * amp * 0.5;

  return {
    pitchRad: Number(pitchRad.toFixed(6)),
    rollRad: Number(rollRad.toFixed(6)),
    yawRad: Number(yawRad.toFixed(6))
  };
}
