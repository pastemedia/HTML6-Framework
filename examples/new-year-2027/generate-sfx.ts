import fs from "node:fs";
import path from "node:path";
import { sha256Bytes, type AssetLockEntry, type AssetLockfile } from "../../packages/ir/dist/index.js";
import { encodeWavPCM16, MASTER_SAMPLE_RATE } from "../../packages/audio/dist/index.js";

const PROJECT_DIR = path.resolve("examples/new-year-2027");
const FIXTURES_DIR = path.resolve("fixtures");
const SR = MASTER_SAMPLE_RATE;

function mulberry32(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * SFX-only countdown beat (3.5s @ 48 kHz stereo):
 * Crisp crystalline countdown ticks synced to 0.2s ("3"), 1.2s ("2"), 2.2s ("1")
 * + dramatic sub-bass & air-whoosh riser (2.4s..3.5s) into midnight.
 * Zero music, zero voiceover.
 */
function synthesizeCountdownSfx(durationSeconds = 3.5): Uint8Array {
  const total = Math.round(durationSeconds * SR);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const rand = mulberry32(2027001);

  // Countdown crystal ticks + subtle sub thump
  const ticks = [
    { t: 0.2, freq: 880, pan: -0.25 },
    { t: 1.2, freq: 1046.5, pan: 0.25 },
    { t: 2.2, freq: 1318.5, pan: 0.0 }
  ];
  for (const tk of ticks) {
    const s0 = Math.floor(tk.t * SR);
    const s1 = Math.min(total, Math.floor((tk.t + 0.55) * SR));
    const gL = Math.cos(((tk.pan + 1) * Math.PI) / 4);
    const gR = Math.sin(((tk.pan + 1) * Math.PI) / 4);
    for (let i = s0; i < s1; i++) {
      const dt = (i - s0) / SR;
      const click =
        Math.sin(2 * Math.PI * tk.freq * dt) * Math.exp(-dt * 11) * 0.42 +
        Math.sin(2 * Math.PI * tk.freq * 2.0 * dt) * Math.exp(-dt * 18) * 0.18 +
        Math.sin(2 * Math.PI * (95 * Math.exp(-dt * 8)) * dt) * Math.exp(-dt * 9) * 0.38;
      const env = Math.min(1, dt / 0.002);
      left[i] = left[i]! + click * env * gL;
      right[i] = right[i]! + click * env * gR;
    }
  }

  // Dramatic air-whoosh + sub riser into midnight (2.35s..3.5s)
  const r0 = Math.floor(2.35 * SR);
  const r1 = total;
  let lp = 0;
  let subPhase = 0;
  for (let i = r0; i < r1; i++) {
    const u = (i - r0) / Math.max(1, r1 - r0);
    const noise = rand() * 2 - 1;
    const cutoff = 0.02 + u * u * 0.45;
    lp = lp + (noise - lp) * cutoff;
    const subFreq = 45 + u * u * 165;
    subPhase += (2 * Math.PI * subFreq) / SR;
    const whoosh = (lp * 0.45 + Math.sin(subPhase) * 0.25) * Math.pow(u, 1.8);
    left[i] = left[i]! + whoosh;
    right[i] = right[i]! + whoosh * 0.96;
  }

  return encodeWavPCM16({ sampleRate: SR, channels: 2, length: total, left, right });
}

/**
 * SFX-only midnight impact & stereo fireworks barrage (3.5s or 3.0s @ 48 kHz stereo):
 * Deep resonant gong/shockwave + title reveal shimmer + stereo firework whistles, booms, crackles.
 * Zero music, zero voiceover.
 */
function synthesizeFireworksImpactSfx(
  durationSeconds: number,
  includeMidnightGong: boolean,
  bursts: Array<{ burstSec: number; pan: number; pitch: number }>,
  seed: number
): Uint8Array {
  const total = Math.round(durationSeconds * SR);
  const left = new Float32Array(total);
  const right = new Float32Array(total);
  const rand = mulberry32(seed);

  if (includeMidnightGong) {
    // Deep cinematic impact boom + shimmering metallic bell transient at t = 0.0s
    const gEnd = Math.min(total, Math.floor(2.6 * SR));
    let lp = 0;
    for (let i = 0; i < gEnd; i++) {
      const dt = i / SR;
      const noise = rand() * 2 - 1;
      lp = lp * 0.94 + noise * 0.06;
      const subBoom = Math.sin(2 * Math.PI * (68 * Math.exp(-dt * 2.2)) * dt) * Math.exp(-dt * 2.6) * 0.55;
      const gong =
        (Math.sin(2 * Math.PI * 261.6 * dt) * 0.28 +
          Math.sin(2 * Math.PI * 523.25 * dt) * 0.16 +
          Math.sin(2 * Math.PI * 1046.5 * dt) * 0.1) *
        Math.exp(-dt * 1.9);
      const val = (subBoom + gong + lp * Math.exp(-dt * 4.5) * 0.4) * Math.min(1, dt / 0.004);
      left[i] = left[i]! + val;
      right[i] = right[i]! + val;
    }

    // Crisp sparkly title shimmer sweep at 0.15s..0.95s
    const shimmerFreqs = [1318.5, 1567.98, 2093.0, 2637.02, 3135.96];
    shimmerFreqs.forEach((f, idx) => {
      const s0 = Math.floor((0.15 + idx * 0.07) * SR);
      const s1 = Math.min(total, Math.floor((0.15 + idx * 0.07 + 0.65) * SR));
      const pan = (idx - 2) * 0.3;
      const gL = Math.cos(((pan + 1) * Math.PI) / 4);
      const gR = Math.sin(((pan + 1) * Math.PI) / 4);
      for (let i = s0; i < s1; i++) {
        const dt = (i - s0) / SR;
        const val = Math.sin(2 * Math.PI * f * dt) * Math.min(1, dt / 0.004) * Math.exp(-dt * 5.5) * 0.12;
        left[i] = left[i]! + val * gL;
        right[i] = right[i]! + val * gR;
      }
    });
  }

  for (const b of bursts) {
    const gL = Math.cos(((b.pan + 1) * Math.PI) / 4);
    const gR = Math.sin(((b.pan + 1) * Math.PI) / 4);

    // Rising rocket whistle
    const w0 = Math.max(0, Math.floor((b.burstSec - 0.36) * SR));
    const w1 = Math.min(total, Math.floor(b.burstSec * SR));
    let phase = 0;
    for (let i = w0; i < w1; i++) {
      const u = (i - w0) / Math.max(1, w1 - w0);
      phase += (2 * Math.PI * (850 + u * 1850)) / SR;
      const wVal = Math.sin(phase) * Math.sin(u * Math.PI) * 0.09;
      left[i] = left[i]! + wVal * gL;
      right[i] = right[i]! + wVal * gR;
    }

    // Aerial explosion boom + stereo crackle tail
    const b0 = Math.floor(b.burstSec * SR);
    const b1 = Math.min(total, Math.floor((b.burstSec + 1.35) * SR));
    let lp = 0;
    for (let i = b0; i < b1; i++) {
      const dt = (i - b0) / SR;
      const n = rand() * 2 - 1;
      lp = lp * 0.91 + n * 0.09;
      const boom =
        (Math.sin(2 * Math.PI * (b.pitch * Math.exp(-dt * 2.4)) * dt) * 0.72 + lp * 1.45) *
        Math.exp(-dt * 4.2);
      const pop = dt > 0.07 && rand() > 0.989 ? (rand() * 2 - 1) * Math.exp(-dt * 1.9) * 0.85 : 0;
      const crackle = (n - lp) * Math.exp(-dt * 3.1) * 0.16;
      const val = (boom * 0.48 + crackle + pop) * Math.min(1, dt / 0.003);
      left[i] = left[i]! + val * gL;
      right[i] = right[i]! + val * gR;
    }
  }

  // Smooth tail fade on final 0.3s
  const fade = Math.min(total, Math.floor(0.3 * SR));
  for (let i = 0; i < fade; i++) {
    const idx = total - 1 - i;
    const g = i / fade;
    left[idx] = left[idx]! * g;
    right[idx] = right[idx]! * g;
  }

  return encodeWavPCM16({ sampleRate: SR, channels: 2, length: total, left, right });
}

function recordEntry(
  lockAssets: Record<string, AssetLockEntry>,
  meta: Omit<AssetLockEntry, "sha256" | "size">,
  bytes: Uint8Array
) {
  const dest = path.join(PROJECT_DIR, meta.path);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, bytes);
  lockAssets[`${meta.id}@${meta.version}`] = {
    ...meta,
    sha256: sha256Bytes(bytes),
    size: bytes.byteLength
  };
}

function main() {
  // Clean old voice/music files so project contains ONLY scene assets & SFX
  for (const sub of ["audio", "visemes"]) {
    const dir = path.join(PROJECT_DIR, sub);
    if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.mkdirSync(path.join(PROJECT_DIR, "assets"), { recursive: true });
  fs.mkdirSync(path.join(PROJECT_DIR, "audio"), { recursive: true });

  const baseLock = JSON.parse(
    fs.readFileSync(path.join(FIXTURES_DIR, "assets.lock.json"), "utf8")
  ) as AssetLockfile;
  const lockAssets: Record<string, AssetLockEntry> = {};

  // Scene-only visual fixtures (NO character GLBs, NO music, NO voice!)
  for (const key of ["village@1", "crate@1", "sky-matte@1"]) {
    const entry = baseLock.assets[key]!;
    const bytes = new Uint8Array(fs.readFileSync(path.join(FIXTURES_DIR, entry.path)));
    recordEntry(
      lockAssets,
      {
        id: entry.id,
        version: entry.version,
        kind: entry.kind,
        path: entry.path,
        license: entry.license,
        ...(entry.author ? { author: entry.author } : {}),
        ...(entry.compatibleThemes ? { compatibleThemes: entry.compatibleThemes } : {}),
        ...(entry.materialProfile ? { materialProfile: entry.materialProfile } : {}),
        ...(entry.bounds ? { bounds: entry.bounds } : {}),
        ...(entry.provenance ? { provenance: entry.provenance } : {})
      },
      bytes
    );
  }

  // Beat 1 SFX: Countdown ticks + midnight riser (3.5s)
  recordEntry(
    lockAssets,
    {
      id: "sfx-countdown",
      version: "1",
      kind: "audio",
      path: "audio/sfx-countdown.wav",
      license: "MIT",
      provenance: "48kHz stereo SFX-only countdown crystal ticks and midnight air-whoosh riser"
    },
    synthesizeCountdownSfx(3.5)
  );

  // Beat 2 SFX: Midnight impact gong + title shimmer + aerial fireworks (3.5s)
  recordEntry(
    lockAssets,
    {
      id: "sfx-midnight-reveal",
      version: "1",
      kind: "audio",
      path: "audio/sfx-midnight-reveal.wav",
      license: "MIT",
      provenance: "48kHz stereo SFX-only midnight shockwave gong, shimmer chime, and stereo fireworks"
    },
    synthesizeFireworksImpactSfx(
      3.5,
      true,
      [
        { burstSec: 0.45, pan: -0.68, pitch: 70 },
        { burstSec: 1.15, pan: 0.65, pitch: 62 },
        { burstSec: 1.95, pan: -0.32, pitch: 78 },
        { burstSec: 2.65, pan: 0.48, pitch: 64 }
      ],
      2027002
    )
  );

  // Beat 3 SFX: Grand finale fireworks barrage & sparkle cascade (3.0s)
  recordEntry(
    lockAssets,
    {
      id: "sfx-finale-fireworks",
      version: "1",
      kind: "audio",
      path: "audio/sfx-finale-fireworks.wav",
      license: "MIT",
      provenance: "48kHz stereo SFX-only grand finale fireworks barrage and crackles"
    },
    synthesizeFireworksImpactSfx(
      3.0,
      false,
      [
        { burstSec: 0.35, pan: -0.55, pitch: 68 },
        { burstSec: 0.95, pan: 0.58, pitch: 74 },
        { burstSec: 1.55, pan: -0.15, pitch: 60 },
        { burstSec: 2.05, pan: 0.25, pitch: 72 }
      ],
      2027003
    )
  );

  const lockfile: AssetLockfile = { schemaVersion: "0.1.0", assets: lockAssets };
  fs.writeFileSync(path.join(PROJECT_DIR, "assets.lock.json"), JSON.stringify(lockfile, null, 2) + "\n");
  console.log(`Generated scene-only + SFX-only New Year 2027 assets (${Object.keys(lockAssets).length} assets)`);
}

main();
