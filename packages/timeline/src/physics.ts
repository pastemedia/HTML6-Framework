import { frameToSeconds, type RationalFps, type Vec3 } from "@omega/html6-ir";

export interface RigidBodyConfig {
  id: string;
  mode?: "dynamic" | "static";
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
 * Deterministic fixed-timestep (default 120 Hz) multi-body rigid-body physics baker (Spec §8).
 * Supports gravity, damping, ground-plane bounce/friction, scheduled impulses, and pairwise
 * sphere-sphere elastic/inelastic collisions between dynamic & static bodies.
 * Produces frame-indexed checkpoints so arbitrary random-access seeking is O(1) and bit-identical.
 */
export function bakeMultiBodyPhysics(
  configs: readonly RigidBodyConfig[],
  totalFrames: number,
  fps: RationalFps,
  substepHz = 120,
  checkpointInterval = 24
): Map<string, BakedPhysicsTrack> {
  const dt = 1 / substepHz;

  interface BodyState {
    id: string;
    dynamic: boolean;
    invMass: number;
    gravity: Vec3;
    restitution: number;
    damping: number;
    groundY: number;
    radius: number;
    minCenterY: number;
    px: number;
    py: number;
    pz: number;
    vx: number;
    vy: number;
    vz: number;
    impulses: Array<{ timeSeconds: number; impulse: Vec3 }>;
    impCursor: number;
    frames: BakedPhysicsFrame[];
    checkpoints: Record<number, BakedPhysicsFrame>;
  }

  const bodies: BodyState[] = configs.map((c) => {
    const dynamic = (c.mode ?? "dynamic") === "dynamic";
    const mass = Math.max(0.001, c.mass ?? 1);
    const radius = Math.max(0, c.radius ?? 0);
    const groundY = c.groundY ?? 0;
    return {
      id: c.id,
      dynamic,
      invMass: dynamic ? 1 / mass : 0,
      gravity: c.gravity ?? [0, -9.81, 0],
      restitution: Math.max(0, Math.min(1, c.restitution ?? 0.45)),
      damping: Math.max(0, Math.min(1, c.linearDamping ?? 0.02)),
      groundY,
      radius,
      minCenterY: groundY + radius,
      px: c.initialPosition[0],
      py: c.initialPosition[1],
      pz: c.initialPosition[2],
      vx: dynamic ? (c.initialVelocity?.[0] ?? 0) : 0,
      vy: dynamic ? (c.initialVelocity?.[1] ?? 0) : 0,
      vz: dynamic ? (c.initialVelocity?.[2] ?? 0) : 0,
      impulses: [...(c.impulses ?? [])].sort((a, b) => a.timeSeconds - b.timeSeconds),
      impCursor: 0,
      frames: [],
      checkpoints: {}
    };
  });

  let simTime = 0;

  for (let f = 0; f < totalFrames; f++) {
    const targetTime = frameToSeconds(f, fps);
    while (simTime + dt * 0.5 <= targetTime) {
      // 1. Apply impulses and integrate velocities & positions
      for (const b of bodies) {
        if (!b.dynamic) continue;
        while (b.impCursor < b.impulses.length && b.impulses[b.impCursor]!.timeSeconds <= simTime + dt * 0.5) {
          const imp = b.impulses[b.impCursor]!.impulse;
          b.vx += imp[0] * b.invMass;
          b.vy += imp[1] * b.invMass;
          b.vz += imp[2] * b.invMass;
          b.impCursor++;
        }

        b.vx = (b.vx + b.gravity[0] * dt) * (1 - b.damping * dt);
        b.vy = (b.vy + b.gravity[1] * dt) * (1 - b.damping * dt);
        b.vz = (b.vz + b.gravity[2] * dt) * (1 - b.damping * dt);

        b.px += b.vx * dt;
        b.py += b.vy * dt;
        b.pz += b.vz * dt;
      }

      // 2. Pairwise sphere-sphere collision resolution (deterministic index order)
      for (let i = 0; i < bodies.length; i++) {
        const a = bodies[i]!;
        for (let j = i + 1; j < bodies.length; j++) {
          const b = bodies[j]!;
          if (!a.dynamic && !b.dynamic) continue;
          const minDist = a.radius + b.radius;
          if (minDist <= 0) continue;

          const dx = b.px - a.px;
          const dy = b.py - a.py;
          const dz = b.pz - a.pz;
          const distSq = dx * dx + dy * dy + dz * dz;
          if (distSq >= minDist * minDist) continue;

          const dist = Math.sqrt(distSq);
          const nx = dist > 1e-6 ? dx / dist : 0;
          const ny = dist > 1e-6 ? dy / dist : 1;
          const nz = dist > 1e-6 ? dz / dist : 0;
          const penetration = minDist - dist;
          const invMassSum = a.invMass + b.invMass;
          if (invMassSum <= 0) continue;

          // Positional correction
          const corr = penetration / invMassSum;
          if (a.dynamic) {
            a.px -= nx * corr * a.invMass;
            a.py -= ny * corr * a.invMass;
            a.pz -= nz * corr * a.invMass;
          }
          if (b.dynamic) {
            b.px += nx * corr * b.invMass;
            b.py += ny * corr * b.invMass;
            b.pz += nz * corr * b.invMass;
          }

          // Relative velocity along contact normal
          const rvx = b.vx - a.vx;
          const rvy = b.vy - a.vy;
          const rvz = b.vz - a.vz;
          const velAlongNormal = rvx * nx + rvy * ny + rvz * nz;
          if (velAlongNormal < 0) {
            const e = Math.min(a.restitution, b.restitution);
            const jImp = (-(1 + e) * velAlongNormal) / invMassSum;
            if (a.dynamic) {
              a.vx -= jImp * a.invMass * nx;
              a.vy -= jImp * a.invMass * ny;
              a.vz -= jImp * a.invMass * nz;
            }
            if (b.dynamic) {
              b.vx += jImp * b.invMass * nx;
              b.vy += jImp * b.invMass * ny;
              b.vz += jImp * b.invMass * nz;
            }
          }
        }
      }

      // 3. Ground plane constraints
      for (const b of bodies) {
        if (!b.dynamic) continue;
        if (b.py < b.minCenterY) {
          b.py = b.minCenterY;
          if (b.vy < 0) {
            b.vy = -b.vy * b.restitution;
            if (Math.abs(b.vy) < 0.08) b.vy = 0;
            b.vx *= 0.88;
            b.vz *= 0.88;
          }
        }
      }

      simTime += dt;
    }

    for (const b of bodies) {
      const snap: BakedPhysicsFrame = {
        frame: f,
        position: [Number(b.px.toFixed(6)), Number(b.py.toFixed(6)), Number(b.pz.toFixed(6))],
        velocity: [Number(b.vx.toFixed(6)), Number(b.vy.toFixed(6)), Number(b.vz.toFixed(6))],
        grounded: b.py <= b.minCenterY + 1e-4 && Math.abs(b.vy) < 0.05
      };
      b.frames.push(snap);
      if (f % checkpointInterval === 0 || f === totalFrames - 1) {
        b.checkpoints[f] = snap;
      }
    }
  }

  const out = new Map<string, BakedPhysicsTrack>();
  for (const b of bodies) {
    out.set(b.id, {
      bodyId: b.id,
      fps,
      substepHz,
      frames: b.frames,
      checkpoints: b.checkpoints
    });
  }
  return out;
}

/**
 * Single-body convenience wrapper around bakeMultiBodyPhysics (backwards compatible).
 */
export function bakePhysicsTrack(
  config: RigidBodyConfig,
  totalFrames: number,
  fps: RationalFps,
  substepHz = 120,
  checkpointInterval = 24
): BakedPhysicsTrack {
  return bakeMultiBodyPhysics([config], totalFrames, fps, substepHz, checkpointInterval).get(config.id)!;
}

export function sampleBakedPhysics(track: BakedPhysicsTrack, frame: number): BakedPhysicsFrame {
  const idx = Math.max(0, Math.min(track.frames.length - 1, Math.trunc(frame)));
  return track.frames[idx]!;
}
