import { frameToSeconds, type RationalFps, type Vec3 } from "@omega/html6-ir";

export interface RigidBodyConfig {
  id: string;
  initialPosition: Vec3;
  initialVelocity?: Vec3;
  mass?: number;
  gravity?: Vec3;
  restitution?: number; // bounce [0..1]
  linearDamping?: number;
  groundY?: number;
  radius?: number;
  impulses?: Array<{ timeSeconds: number; impulse: Vec3 }>;
}

export interface BakedPhysicsFrame {
  frame: number;
  position: Vec3;
  velocity: Vec3;
  grounded: boolean;
}

export interface BakedPhysicsTrack {
  bodyId: string;
  fps: RationalFps;
  substepHz: number;
  frames: BakedPhysicsFrame[];
  checkpoints: Record<number, BakedPhysicsFrame>;
}

/**
 * Deterministic fixed-timestep (default 120 Hz) rigid-body physics baker (Spec §8).
 * Produces frame-indexed checkpoints so arbitrary random-access seeking is O(1)
 * and bit-for-bit identical across preview and offline export.
 */
export function bakePhysicsTrack(
  config: RigidBodyConfig,
  totalFrames: number,
  fps: RationalFps,
  substepHz = 120,
  checkpointInterval = 24
): BakedPhysicsTrack {
  const dt = 1 / substepHz;
  const mass = Math.max(0.001, config.mass ?? 1);
  const gravity: Vec3 = config.gravity ?? [0, -9.81, 0];
  const restitution = Math.max(0, Math.min(1, config.restitution ?? 0.45));
  const damping = Math.max(0, Math.min(1, config.linearDamping ?? 0.02));
  const groundY = config.groundY ?? 0;
  const radius = Math.max(0, config.radius ?? 0);
  const minCenterY = groundY + radius;

  let px = config.initialPosition[0];
  let py = config.initialPosition[1];
  let pz = config.initialPosition[2];
  let vx = config.initialVelocity?.[0] ?? 0;
  let vy = config.initialVelocity?.[1] ?? 0;
  let vz = config.initialVelocity?.[2] ?? 0;

  const sortedImpulses = [...(config.impulses ?? [])].sort((a, b) => a.timeSeconds - b.timeSeconds);
  let impCursor = 0;

  let simTime = 0;
  const frames: BakedPhysicsFrame[] = [];
  const checkpoints: Record<number, BakedPhysicsFrame> = {};

  for (let f = 0; f < totalFrames; f++) {
    const targetTime = frameToSeconds(f, fps);
    while (simTime + dt * 0.5 <= targetTime) {
      // Apply scheduled impulses deterministically
      while (impCursor < sortedImpulses.length && sortedImpulses[impCursor]!.timeSeconds <= simTime + dt * 0.5) {
        const imp = sortedImpulses[impCursor]!.impulse;
        vx += imp[0] / mass;
        vy += imp[1] / mass;
        vz += imp[2] / mass;
        impCursor++;
      }

      // Semi-implicit Euler integration
      vx = (vx + gravity[0] * dt) * (1 - damping * dt);
      vy = (vy + gravity[1] * dt) * (1 - damping * dt);
      vz = (vz + gravity[2] * dt) * (1 - damping * dt);

      px += vx * dt;
      py += vy * dt;
      pz += vz * dt;

      if (py < minCenterY) {
        py = minCenterY;
        if (vy < 0) {
          vy = -vy * restitution;
          if (Math.abs(vy) < 0.08) vy = 0;
          vx *= 0.88;
          vz *= 0.88;
        }
      }

      simTime += dt;
    }

    const snap: BakedPhysicsFrame = {
      frame: f,
      position: [Number(px.toFixed(6)), Number(py.toFixed(6)), Number(pz.toFixed(6))],
      velocity: [Number(vx.toFixed(6)), Number(vy.toFixed(6)), Number(vz.toFixed(6))],
      grounded: py <= minCenterY + 1e-4 && Math.abs(vy) < 0.05
    };
    frames.push(snap);
    if (f % checkpointInterval === 0 || f === totalFrames - 1) {
      checkpoints[f] = snap;
    }
  }

  return {
    bodyId: config.id,
    fps,
    substepHz,
    frames,
    checkpoints
  };
}

export function sampleBakedPhysics(track: BakedPhysicsTrack, frame: number): BakedPhysicsFrame {
  const idx = Math.max(0, Math.min(track.frames.length - 1, Math.trunc(frame)));
  return track.frames[idx]!;
}
