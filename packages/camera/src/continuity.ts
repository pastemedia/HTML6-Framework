import type { Diagnostic, SceneIR, Vec3 } from "@omega/html6-ir";
import { solveCameraPose } from "./solver.js";

function cross2D(ax: number, az: number, bx: number, bz: number): number {
  return ax * bz - az * bx;
}

/**
 * Validates cinematography continuity across consecutive shots in each scene:
 * - 180-degree rule / axis-of-action crossing between two-character shots
 * - Abrupt jump-cut detection (same camera/framing/lens with tiny angle delta)
 * Respects explicit `director-override="true"` attributes on shots.
 */
export function validateShotContinuity(ir: SceneIR): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  const aspect = ir.film.width / ir.film.height;

  for (const scene of ir.scenes) {
    const actorPositions = new Map<string, Vec3>();
    for (const layer of scene.layers) {
      for (const item of layer.items) {
        if (item.kind !== "matte") {
          actorPositions.set(item.id, item.transform.position);
        }
      }
    }

    const sortedShots = [...scene.timeline.shots].sort((a, b) => a.startFrame - b.startFrame);
    let prevSide: number | undefined;
    let prevCameraId: string | undefined;
    let prevPos: Vec3 | undefined;

    for (const shot of sortedShots) {
      if (shot.directorOverride) {
        prevCameraId = shot.camera;
        continue;
      }
      const cam = scene.cameras.find((c) => c.id === shot.camera);
      if (!cam) continue;

      const primaryPos = cam.target ? actorPositions.get(cam.target) : undefined;
      const secondaryPos = cam.secondaryTarget ? actorPositions.get(cam.secondaryTarget) : undefined;

      const pose = solveCameraPose({
        camera: cam,
        aspect,
        progress: 0,
        elapsedSeconds: 0,
        seed: ir.film.seed,
        motionOverride: shot.motion,
        ...(shot.framing ? { framingOverride: shot.framing } : {}),
        ...(shot.focalLengthMm ? { focalLengthOverrideMm: shot.focalLengthMm } : {}),
        ...(primaryPos ? { targetPosition: primaryPos } : {}),
        ...(secondaryPos ? { secondaryPosition: secondaryPos } : {})
      });

      // Check 180-degree rule when a line of action exists between two targets
      if (primaryPos && secondaryPos) {
        const lineX = secondaryPos[0] - primaryPos[0];
        const lineZ = secondaryPos[2] - primaryPos[2];
        const camX = pose.position[0] - primaryPos[0];
        const camZ = pose.position[2] - primaryPos[2];
        const side = Math.sign(cross2D(lineX, lineZ, camX, camZ));

        if (prevSide !== undefined && side !== 0 && prevSide !== 0 && side !== prevSide) {
          diagnostics.push({
            code: "H6_CONTINUITY_180_RULE",
            severity: "warning",
            path: `/scenes/${scene.id}/timeline/shots/${shot.id}`,
            message: `Shot "${shot.id}" appears to cross the 180-degree axis of action between "${cam.target}" and "${cam.secondaryTarget}". Add director-override="true" if intentional.`,
            ...(shot.location ? { location: shot.location } : {})
          });
        }
        if (side !== 0) prevSide = side;
      }

      // Check abrupt jump cut on consecutive shots with same camera & tiny move
      if (prevCameraId === shot.camera && prevPos) {
        const delta = Math.hypot(
          pose.position[0] - prevPos[0],
          pose.position[1] - prevPos[1],
          pose.position[2] - prevPos[2]
        );
        if (delta > 0.05 && delta < 0.35) {
          diagnostics.push({
            code: "H6_CONTINUITY_JUMP_CUT",
            severity: "warning",
            path: `/scenes/${scene.id}/timeline/shots/${shot.id}`,
            message: `Shot "${shot.id}" reuses camera "${shot.camera}" with a small position shift (${delta.toFixed(2)}m), which may read as a jump cut.`,
            ...(shot.location ? { location: shot.location } : {})
          });
        }
      }

      prevCameraId = shot.camera;
      prevPos = pose.position;
    }
  }

  return diagnostics;
}
