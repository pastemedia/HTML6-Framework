import type { Vec3 } from "@omega/html6-ir";

export interface LookAtAngles {
  headYawDeg: number; // clamped [-65, 65]
  headPitchDeg: number; // clamped [-30, 30]
  inFrontOfActor: boolean;
}

/**
 * Solves anatomical head look-at yaw/pitch angles for an actor facing `actorYawDeg`
 * toward a world target position (another actor, prop, or camera).
 */
export function solveActorLookAt(
  actorPos: Vec3,
  actorYawDeg: number,
  targetPos: Vec3,
  actorEyeHeight = 1.52,
  targetEyeHeight = 1.52
): LookAtAngles {
  const dx = targetPos[0] - actorPos[0];
  const dy = (targetPos[1] + targetEyeHeight) - (actorPos[1] + actorEyeHeight);
  const dz = targetPos[2] - actorPos[2];

  const horizDist = Math.max(0.001, Math.hypot(dx, dz));
  const worldYawDeg = (Math.atan2(dx, dz) * 180) / Math.PI;
  let relYaw = worldYawDeg - actorYawDeg;
  // Normalize into [-180, 180]
  while (relYaw > 180) relYaw -= 360;
  while (relYaw < -180) relYaw += 360;

  const pitchDeg = (Math.atan2(dy, horizDist) * 180) / Math.PI;
  const inFrontOfActor = Math.abs(relYaw) <= 100;

  return {
    headYawDeg: Math.max(-65, Math.min(65, Number(relYaw.toFixed(3)))),
    headPitchDeg: Math.max(-30, Math.min(30, Number(pitchDeg.toFixed(3)))),
    inFrontOfActor
  };
}
