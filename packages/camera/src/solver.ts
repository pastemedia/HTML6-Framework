import type { AABB, CameraFraming, CameraIR, CameraMotion, Vec3 } from "@omega/html6-ir";
import { deterministicSmoothNoise } from "@omega/html6-timeline";
import { computeHorizontalFovDeg, computeVerticalFovDeg } from "./filmback.js";

export interface SolvedCameraPose {
  cameraId: string;
  position: Vec3;
  lookAt: Vec3;
  up: Vec3;
  focalLengthMm: number;
  sensorWidthMm: number;
  hfovDeg: number;
  vfovDeg: number;
  near: number;
  far: number;
  focusDistance: number;
}

export interface CameraSolveContext {
  camera: CameraIR;
  aspect: number;
  progress: number; // [0..1] across shot
  elapsedSeconds: number;
  seed: number;
  motionOverride?: CameraMotion;
  framingOverride?: CameraFraming;
  focalLengthOverrideMm?: number;
  targetPosition?: Vec3;
  targetBounds?: AABB;
  secondaryPosition?: Vec3;
  obstacles?: AABB[];
}

const DEFAULT_ACTOR_BOUNDS: AABB = {
  min: [-0.4, 0, -0.35],
  max: [0.4, 1.75, 0.35]
};

function add3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

function len3(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

function pointInsideBox(p: Vec3, box: AABB, pad = 0.25): boolean {
  return (
    p[0] >= box.min[0] - pad &&
    p[0] <= box.max[0] + pad &&
    p[1] >= box.min[1] - pad &&
    p[1] <= box.max[1] + pad &&
    p[2] >= box.min[2] - pad &&
    p[2] <= box.max[2] + pad
  );
}

/**
 * Solves camera position, target look-at, FOV, and motion path for all 13
 * cinematography presets using subject bounds, 36mm filmback, safe framing,
 * and basic obstacle avoidance.
 */
export function solveCameraPose(ctx: CameraSolveContext): SolvedCameraPose {
  const { camera, aspect, progress, elapsedSeconds, seed } = ctx;
  const focalLengthMm = ctx.focalLengthOverrideMm ?? camera.focalLengthMm;
  const sensorWidthMm = camera.sensorWidthMm;
  const framing = ctx.framingOverride ?? camera.framing;
  const motion = ctx.motionOverride ?? camera.motion;

  const vfovDeg = computeVerticalFovDeg(focalLengthMm, aspect, sensorWidthMm);
  const hfovDeg = computeHorizontalFovDeg(focalLengthMm, sensorWidthMm);
  const vfovRad = (vfovDeg * Math.PI) / 180;

  const subjectOrigin = ctx.targetPosition ?? [0, 0, 0];
  const bounds = ctx.targetBounds ?? DEFAULT_ACTOR_BOUNDS;
  const subjectHeight = Math.max(0.5, bounds.max[1] - bounds.min[1]);

  // Framing vertical coverage fraction and eye/chest aim height
  const framingSpec: Record<CameraFraming, { visibleHeight: number; aimRatio: number; sideAngleDeg: number }> = {
    establishing: { visibleHeight: subjectHeight * 4.5, aimRatio: 0.65, sideAngleDeg: 18 },
    wide: { visibleHeight: subjectHeight * 2.1, aimRatio: 0.52, sideAngleDeg: 10 },
    medium: { visibleHeight: subjectHeight * 1.15, aimRatio: 0.68, sideAngleDeg: 6 },
    "close-up": { visibleHeight: subjectHeight * 0.45, aimRatio: 0.85, sideAngleDeg: 4 },
    "extreme-close-up": { visibleHeight: subjectHeight * 0.22, aimRatio: 0.88, sideAngleDeg: 2 },
    "over-shoulder": { visibleHeight: subjectHeight * 0.85, aimRatio: 0.78, sideAngleDeg: 28 },
    "two-shot": { visibleHeight: subjectHeight * 1.6, aimRatio: 0.62, sideAngleDeg: 0 },
    custom: { visibleHeight: subjectHeight * 1.5, aimRatio: 0.6, sideAngleDeg: 0 }
  };

  const spec = framingSpec[framing];
  const safeDist = Math.max(0.75, spec.visibleHeight / (2 * Math.tan(vfovRad / 2)));

  let baseLookAt: Vec3 = camera.lookAt ?? [
    subjectOrigin[0],
    subjectOrigin[1] + bounds.min[1] + subjectHeight * spec.aimRatio,
    subjectOrigin[2]
  ];

  // Two-shot averages primary and secondary actor positions
  if (framing === "two-shot" && ctx.secondaryPosition) {
    baseLookAt = [
      (subjectOrigin[0] + ctx.secondaryPosition[0]) / 2,
      baseLookAt[1],
      (subjectOrigin[2] + ctx.secondaryPosition[2]) / 2
    ];
  }

  let basePos: Vec3;
  if (camera.position) {
    basePos = camera.position;
  } else if (framing === "over-shoulder" && ctx.secondaryPosition) {
    // Position behind secondary actor's right shoulder looking at primary actor
    const dir = sub3(subjectOrigin, ctx.secondaryPosition);
    const dLen = Math.max(0.01, len3(dir));
    const nx = dir[0] / dLen;
    const nz = dir[2] / dLen;
    // Perpendicular right vector
    const rx = -nz;
    const rz = nx;
    basePos = [
      ctx.secondaryPosition[0] - nx * 1.15 + rx * 0.52,
      ctx.secondaryPosition[1] + subjectHeight * 0.86,
      ctx.secondaryPosition[2] - nz * 1.15 + rz * 0.52
    ];
  } else {
    const rad = (spec.sideAngleDeg * Math.PI) / 180;
    const dist = framing === "two-shot" && ctx.secondaryPosition
      ? Math.max(safeDist, len3(sub3(subjectOrigin, ctx.secondaryPosition)) * 1.65)
      : safeDist;
    basePos = [
      baseLookAt[0] + Math.sin(rad) * dist,
      baseLookAt[1] + (framing === "establishing" ? 2.4 : 0.12),
      baseLookAt[2] + Math.cos(rad) * dist
    ];
  }

  // Smooth S-curve progress for cinematic ease-in/out motion
  const t = Math.max(0, Math.min(1, progress));
  const smoothT = t * t * (3 - 2 * t);

  let pos: Vec3 = basePos;
  let lookAt: Vec3 = baseLookAt;
  const offset = sub3(basePos, baseLookAt);
  const radius = Math.max(0.5, Math.hypot(offset[0], offset[2]));
  const baseAngle = Math.atan2(offset[0], offset[2]);

  switch (motion) {
    case "dolly-in": {
      const factor = 1 - 0.32 * smoothT;
      pos = add3(baseLookAt, [offset[0] * factor, offset[1] * (1 - 0.08 * smoothT), offset[2] * factor]);
      break;
    }
    case "dolly-out": {
      const factor = 1 + 0.4 * smoothT;
      pos = add3(baseLookAt, [offset[0] * factor, offset[1] * (1 + 0.1 * smoothT), offset[2] * factor]);
      break;
    }
    case "orbit": {
      const angle = baseAngle + smoothT * (Math.PI / 3);
      pos = [baseLookAt[0] + Math.sin(angle) * radius, basePos[1], baseLookAt[2] + Math.cos(angle) * radius];
      break;
    }
    case "pan-left": {
      lookAt = [baseLookAt[0] - 1.4 * smoothT, baseLookAt[1], baseLookAt[2]];
      break;
    }
    case "pan-right": {
      lookAt = [baseLookAt[0] + 1.4 * smoothT, baseLookAt[1], baseLookAt[2]];
      break;
    }
    case "crane-up": {
      pos = [basePos[0], basePos[1] + 2.2 * smoothT, basePos[2] + 0.6 * smoothT];
      break;
    }
    case "crane-down": {
      pos = [basePos[0], basePos[1] + 2.2 * (1 - smoothT), basePos[2] + 0.6 * (1 - smoothT)];
      break;
    }
    case "tracking": {
      const lateral = (smoothT - 0.5) * 2.2;
      pos = [basePos[0] + lateral, basePos[1], basePos[2]];
      break;
    }
    case "handheld": {
      const nx = deterministicSmoothNoise(seed, 101, elapsedSeconds * 1.6) * 0.08;
      const ny = deterministicSmoothNoise(seed, 202, elapsedSeconds * 1.9) * 0.06;
      const nz = deterministicSmoothNoise(seed, 303, elapsedSeconds * 1.3) * 0.04;
      pos = add3(basePos, [nx, ny, nz]);
      lookAt = add3(baseLookAt, [nx * 0.35, ny * 0.35, 0]);
      break;
    }
    case "rack-focus":
    case "static":
    default:
      break;
  }

  // Basic obstacle avoidance: lift camera gently if inside an obstacle AABB
  if (ctx.obstacles) {
    for (const box of ctx.obstacles) {
      if (pointInsideBox(pos, box)) {
        pos = [pos[0], box.max[1] + 0.45, pos[2]];
      }
    }
  }

  const distToPrimary = Math.max(0.1, len3(sub3(pos, lookAt)));
  const distToSecondary = ctx.secondaryPosition ? Math.max(0.1, len3(sub3(pos, ctx.secondaryPosition))) : distToPrimary;
  const focusDistance =
    motion === "rack-focus" ? distToPrimary + (distToSecondary - distToPrimary) * smoothT : distToPrimary;

  return {
    cameraId: camera.id,
    position: pos,
    lookAt,
    up: [0, 1, 0],
    focalLengthMm,
    sensorWidthMm,
    hfovDeg,
    vfovDeg,
    near: Math.max(0.05, camera.near),
    far: Math.max(camera.near + 10, camera.far),
    focusDistance
  };
}
