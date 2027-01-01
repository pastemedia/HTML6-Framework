import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { zipSync } from "fflate";
import {
  sha256Bytes,
  type ActorManifest,
  type AssetLockEntry,
  type AssetLockfile
} from "../packages/ir/dist/index.js";
import {
  synthesizeAmbienceWav,
  synthesizeMusicBedWav,
  synthesizeSpeechStemWav
} from "../packages/audio/dist/index.js";

const ROOT = process.cwd();
const FIXTURES = path.join(ROOT, "fixtures");

interface MeshGeom {
  positions: number[];
  normals: number[];
  indices: number[];
  morphDeltas?: Record<string, number[]>;
}

function createBoxGeom(w: number, h: number, d: number, yOffset = 0): MeshGeom {
  const hw = w / 2;
  const hh = h / 2;
  const hd = d / 2;
  const yc = yOffset;
  // 24 vertices (4 per face) with exact flat normals
  const faces: Array<{ n: [number, number, number]; v: Array<[number, number, number]> }> = [
    { n: [0, 0, 1], v: [[-hw, yc - hh, hd], [hw, yc - hh, hd], [hw, yc + hh, hd], [-hw, yc + hh, hd]] },
    { n: [0, 0, -1], v: [[hw, yc - hh, -hd], [-hw, yc - hh, -hd], [-hw, yc + hh, -hd], [hw, yc + hh, -hd]] },
    { n: [0, 1, 0], v: [[-hw, yc + hh, hd], [hw, yc + hh, hd], [hw, yc + hh, -hd], [-hw, yc + hh, -hd]] },
    { n: [0, -1, 0], v: [[-hw, yc - hh, -hd], [hw, yc - hh, -hd], [hw, yc - hh, hd], [-hw, yc - hh, hd]] },
    { n: [1, 0, 0], v: [[hw, yc - hh, hd], [hw, yc - hh, -hd], [hw, yc + hh, -hd], [hw, yc + hh, hd]] },
    { n: [-1, 0, 0], v: [[-hw, yc - hh, -hd], [-hw, yc - hh, hd], [-hw, yc + hh, hd], [-hw, yc + hh, -hd]] }
  ];
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  faces.forEach((f, fi) => {
    const base = fi * 4;
    for (const p of f.v) {
      positions.push(p[0], p[1], p[2]);
      normals.push(f.n[0], f.n[1], f.n[2]);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  });
  return { positions, normals, indices };
}

class GlbBuilder {
  private readonly chunks: Uint8Array[] = [];
  private byteLength = 0;
  readonly bufferViews: Array<Record<string, unknown>> = [];
  readonly accessors: Array<Record<string, unknown>> = [];
  readonly materials: Array<Record<string, unknown>> = [];
  readonly meshes: Array<Record<string, unknown>> = [];
  readonly nodes: Array<Record<string, unknown>> = [];
  readonly animations: Array<Record<string, unknown>> = [];

  private appendBytes(bytes: Uint8Array, target?: number): number {
    // 4-byte alignment
    const pad = (4 - (this.byteLength % 4)) % 4;
    if (pad > 0) {
      this.chunks.push(new Uint8Array(pad));
      this.byteLength += pad;
    }
    const byteOffset = this.byteLength;
    this.chunks.push(bytes);
    this.byteLength += bytes.byteLength;
    const bvIdx = this.bufferViews.length;
    this.bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: bytes.byteLength,
      ...(target ? { target } : {})
    });
    return bvIdx;
  }

  addFloatAccessor(data: number[], type: "SCALAR" | "VEC3" | "VEC4", includeMinMax = false, target?: number): number {
    const arr = new Float32Array(data);
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const bv = this.appendBytes(bytes, target);
    const stride = type === "SCALAR" ? 1 : type === "VEC3" ? 3 : 4;
    const count = data.length / stride;
    const acc: Record<string, unknown> = {
      bufferView: bv,
      componentType: 5126, // FLOAT
      count,
      type
    };
    if (includeMinMax && count > 0) {
      const min = new Array<number>(stride).fill(Infinity);
      const max = new Array<number>(stride).fill(-Infinity);
      for (let i = 0; i < count; i++) {
        for (let k = 0; k < stride; k++) {
          const val = data[i * stride + k]!;
          if (val < min[k]!) min[k] = val;
          if (val > max[k]!) max[k] = val;
        }
      }
      acc.min = min;
      acc.max = max;
    }
    const idx = this.accessors.length;
    this.accessors.push(acc);
    return idx;
  }

  addIndexAccessor(indices: number[]): number {
    const arr = new Uint16Array(indices);
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const bv = this.appendBytes(bytes, 34963);
    const idx = this.accessors.length;
    this.accessors.push({
      bufferView: bv,
      componentType: 5123, // UNSIGNED_SHORT
      count: indices.length,
      type: "SCALAR",
      min: [0],
      max: [Math.max(...indices)]
    });
    return idx;
  }

  addMaterial(name: string, rgba: [number, number, number, number], roughness = 0.75, metalness = 0.05): number {
    const idx = this.materials.length;
    this.materials.push({
      name,
      pbrMetallicRoughness: {
        baseColorFactor: rgba,
        roughnessFactor: roughness,
        metallicFactor: metalness
      }
    });
    return idx;
  }

  addMesh(name: string, geom: MeshGeom, materialIndex: number): number {
    const posAcc = this.addFloatAccessor(geom.positions, "VEC3", true, 34962);
    const normAcc = this.addFloatAccessor(geom.normals, "VEC3", false, 34962);
    const idxAcc = this.addIndexAccessor(geom.indices);
    const primitive: Record<string, unknown> = {
      attributes: { POSITION: posAcc, NORMAL: normAcc },
      indices: idxAcc,
      material: materialIndex
    };
    const extras: Record<string, unknown> = {};
    if (geom.morphDeltas && Object.keys(geom.morphDeltas).length > 0) {
      const targetNames = Object.keys(geom.morphDeltas);
      primitive.targets = targetNames.map((tName) => ({
        POSITION: this.addFloatAccessor(geom.morphDeltas![tName]!, "VEC3", true)
      }));
      extras.targetNames = targetNames;
    }
    const idx = this.meshes.length;
    this.meshes.push({
      name,
      primitives: [primitive],
      ...(extras.targetNames ? { extras, weights: new Array((extras.targetNames as string[]).length).fill(0) } : {})
    });
    return idx;
  }

  addNode(node: Record<string, unknown>): number {
    const idx = this.nodes.length;
    this.nodes.push(node);
    return idx;
  }

  buildGlb(rootNodeIndices: number[]): Uint8Array {
    // Pad BIN chunk to 4-byte boundary
    const binPad = (4 - (this.byteLength % 4)) % 4;
    if (binPad > 0) {
      this.chunks.push(new Uint8Array(binPad));
      this.byteLength += binPad;
    }
    const binBuffer = new Uint8Array(this.byteLength);
    let offset = 0;
    for (const c of this.chunks) {
      binBuffer.set(c, offset);
      offset += c.byteLength;
    }

    const gltfJson = {
      asset: { version: "2.0", generator: "Omega HTML6 Fixture Generator (MIT)" },
      scene: 0,
      scenes: [{ nodes: rootNodeIndices }],
      nodes: this.nodes,
      meshes: this.meshes,
      materials: this.materials,
      accessors: this.accessors,
      bufferViews: this.bufferViews,
      buffers: [{ byteLength: binBuffer.byteLength }],
      ...(this.animations.length > 0 ? { animations: this.animations } : {})
    };

    const jsonText = JSON.stringify(gltfJson);
    const jsonRaw = new TextEncoder().encode(jsonText);
    const jsonPad = (4 - (jsonRaw.byteLength % 4)) % 4;
    const jsonChunk = new Uint8Array(jsonRaw.byteLength + jsonPad);
    jsonChunk.set(jsonRaw);
    jsonChunk.fill(0x20, jsonRaw.byteLength); // spaces per GLB 2.0 spec

    const totalLen = 12 + 8 + jsonChunk.byteLength + 8 + binBuffer.byteLength;
    const out = new Uint8Array(totalLen);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x46546c67, true); // glTF
    view.setUint32(4, 2, true); // version 2
    view.setUint32(8, totalLen, true);
    // JSON chunk header
    view.setUint32(12, jsonChunk.byteLength, true);
    view.setUint32(16, 0x4e4f534a, true); // JSON
    out.set(jsonChunk, 20);
    // BIN chunk header
    const binHeaderPos = 20 + jsonChunk.byteLength;
    view.setUint32(binHeaderPos, binBuffer.byteLength, true);
    view.setUint32(binHeaderPos + 4, 0x004e4942, true); // BIN
    out.set(binBuffer, binHeaderPos + 8);
    return out;
  }
}

function eulerYQuat(deg: number): [number, number, number, number] {
  const rad = (deg * Math.PI) / 180;
  return [0, Math.sin(rad / 2), 0, Math.cos(rad / 2)];
}

function eulerXQuat(deg: number): [number, number, number, number] {
  const rad = (deg * Math.PI) / 180;
  return [Math.sin(rad / 2), 0, 0, Math.cos(rad / 2)];
}

function eulerZQuat(deg: number): [number, number, number, number] {
  const rad = (deg * Math.PI) / 180;
  return [0, 0, Math.sin(rad / 2), Math.cos(rad / 2)];
}

function buildHumanoidActorGlb(name: string, outfitRgba: [number, number, number, number], accentRgba: [number, number, number, number]): Uint8Array {
  const b = new GlbBuilder();
  const matOutfit = b.addMaterial(`${name}_outfit`, outfitRgba, 0.72, 0.05);
  const matAccent = b.addMaterial(`${name}_accent`, accentRgba, 0.65, 0.1);
  const matSkin = b.addMaterial(`${name}_skin`, [0.92, 0.76, 0.62, 1], 0.68, 0.0);
  const matHair = b.addMaterial(`${name}_hair`, [0.16, 0.14, 0.19, 1], 0.8, 0.05);

  const torsoMesh = b.addMesh("Torso", createBoxGeom(0.46, 0.58, 0.24, 0.29), matOutfit);
  // Head with jawOpen and smile morph targets!
  const headGeom = createBoxGeom(0.28, 0.3, 0.28, 0.15);
  const vertCount = headGeom.positions.length / 3;
  const jawDelta = new Array<number>(vertCount * 3).fill(0);
  const smileDelta = new Array<number>(vertCount * 3).fill(0);
  for (let i = 0; i < vertCount; i++) {
    const y = headGeom.positions[i * 3 + 1]!;
    if (y < 0.15) {
      jawDelta[i * 3 + 1] = -0.05; // lower jaw drops slightly on jawOpen
    }
    smileDelta[i * 3 + 0] = headGeom.positions[i * 3 + 0]! * 0.08;
  }
  headGeom.morphDeltas = { jawOpen: jawDelta, smile: smileDelta };

  const headMesh = b.addMesh("Head", headGeom, matSkin);
  const hairMesh = b.addMesh("Hair", createBoxGeom(0.3, 0.1, 0.3, 0.31), matHair);
  const armMesh = b.addMesh("Arm", createBoxGeom(0.14, 0.52, 0.14, -0.22), matAccent);
  const legMesh = b.addMesh("Leg", createBoxGeom(0.16, 0.72, 0.16, -0.36), matHair);

  const headNode = b.addNode({ name: "Head", mesh: headMesh, translation: [0, 0.6, 0], children: [] });
  const hairNode = b.addNode({ name: "Hair", mesh: hairMesh });
  (b.nodes[headNode]!.children as number[]).push(hairNode);

  const leftArm = b.addNode({ name: "LeftUpperArm", mesh: armMesh, translation: [-0.32, 0.52, 0] });
  const rightArm = b.addNode({ name: "RightUpperArm", mesh: armMesh, translation: [0.32, 0.52, 0] });
  const spine = b.addNode({
    name: "Spine",
    mesh: torsoMesh,
    translation: [0, 0.76, 0],
    children: [headNode, leftArm, rightArm]
  });
  const leftLeg = b.addNode({ name: "LeftUpperLeg", mesh: legMesh, translation: [-0.13, 0.74, 0] });
  const rightLeg = b.addNode({ name: "RightUpperLeg", mesh: legMesh, translation: [0.13, 0.74, 0] });
  const hips = b.addNode({
    name: "Hips",
    translation: [0, 0, 0],
    children: [spine, leftLeg, rightLeg]
  });

  // Animation clip 1: "idle" (subtle breathing + gentle head look)
  const idleTimes = b.addFloatAccessor([0, 1.0, 2.0], "SCALAR", true);
  const idleHipsTrans = b.addFloatAccessor([0, 0, 0, 0, 0.03, 0, 0, 0, 0], "VEC3");
  const idleHeadRot = b.addFloatAccessor([...eulerYQuat(-6), ...eulerYQuat(6), ...eulerYQuat(-6)], "VEC4");
  b.animations.push({
    name: "idle",
    samplers: [
      { input: idleTimes, output: idleHipsTrans, interpolation: "LINEAR" },
      { input: idleTimes, output: idleHeadRot, interpolation: "LINEAR" }
    ],
    channels: [
      { sampler: 0, target: { node: hips, path: "translation" } },
      { sampler: 1, target: { node: headNode, path: "rotation" } }
    ]
  });

  // Animation clip 2: "walk" (full stride legs + counter-swinging arms + bounce)
  const walkTimes = b.addFloatAccessor([0, 0.25, 0.5, 0.75, 1.0], "SCALAR", true);
  const legSwingA = b.addFloatAccessor(
    [...eulerXQuat(28), ...eulerXQuat(0), ...eulerXQuat(-28), ...eulerXQuat(0), ...eulerXQuat(28)],
    "VEC4"
  );
  const legSwingB = b.addFloatAccessor(
    [...eulerXQuat(-28), ...eulerXQuat(0), ...eulerXQuat(28), ...eulerXQuat(0), ...eulerXQuat(-28)],
    "VEC4"
  );
  const walkBounce = b.addFloatAccessor([0, 0, 0, 0, 0.05, 0, 0, 0, 0, 0, 0.05, 0, 0, 0, 0], "VEC3");
  b.animations.push({
    name: "walk",
    samplers: [
      { input: walkTimes, output: legSwingA, interpolation: "LINEAR" },
      { input: walkTimes, output: legSwingB, interpolation: "LINEAR" },
      { input: walkTimes, output: walkBounce, interpolation: "LINEAR" }
    ],
    channels: [
      { sampler: 0, target: { node: leftLeg, path: "rotation" } },
      { sampler: 1, target: { node: rightLeg, path: "rotation" } },
      { sampler: 1, target: { node: leftArm, path: "rotation" } },
      { sampler: 0, target: { node: rightArm, path: "rotation" } },
      { sampler: 2, target: { node: hips, path: "translation" } }
    ]
  });

  // Animation clip 3: "wave" (friendly raised right arm wave)
  const waveTimes = b.addFloatAccessor([0, 0.35, 0.7, 1.05, 1.4], "SCALAR", true);
  const waveRot = b.addFloatAccessor(
    [...eulerZQuat(125), ...eulerZQuat(155), ...eulerZQuat(120), ...eulerZQuat(155), ...eulerZQuat(125)],
    "VEC4"
  );
  b.animations.push({
    name: "wave",
    samplers: [{ input: waveTimes, output: waveRot, interpolation: "LINEAR" }],
    channels: [{ sampler: 0, target: { node: rightArm, path: "rotation" } }]
  });

  return b.buildGlb([hips]);
}

function buildVillageGlb(): Uint8Array {
  const b = new GlbBuilder();
  const matGrass = b.addMaterial("meadow_grass", [0.32, 0.56, 0.28, 1], 0.9, 0.0);
  const matPath = b.addMaterial("cobble_path", [0.68, 0.62, 0.52, 1], 0.88, 0.0);
  const matWall = b.addMaterial("cottage_wall", [0.92, 0.88, 0.79, 1], 0.85, 0.0);
  const matRoof = b.addMaterial("terracotta_roof", [0.74, 0.28, 0.19, 1], 0.78, 0.05);
  const matWood = b.addMaterial("timber_wood", [0.38, 0.24, 0.14, 1], 0.85, 0.0);
  const matLeaves = b.addMaterial("pine_leaves", [0.16, 0.42, 0.22, 1], 0.82, 0.0);
  const matLantern = b.addMaterial("warm_lantern", [1.0, 0.86, 0.42, 1], 0.25, 0.1);

  const groundMesh = b.addMesh("Ground", createBoxGeom(44, 0.2, 44, -0.1), matGrass);
  const pathMesh = b.addMesh("Path", createBoxGeom(2.6, 0.05, 22, 0.025), matPath);
  const cottageBodyMesh = b.addMesh("CottageBody", createBoxGeom(5.2, 3.2, 4.2, 1.6), matWall);
  const cottageRoofMesh = b.addMesh("CottageRoof", createBoxGeom(5.8, 1.2, 4.8, 3.7), matRoof);
  const doorMesh = b.addMesh("Door", createBoxGeom(1.0, 2.0, 0.16, 1.0), matWood);
  const trunkMesh = b.addMesh("Trunk", createBoxGeom(0.42, 2.2, 0.42, 1.1), matWood);
  const canopyMesh = b.addMesh("Canopy", createBoxGeom(2.1, 2.6, 2.1, 3.1), matLeaves);
  const postMesh = b.addMesh("LanternPost", createBoxGeom(0.14, 2.8, 0.14, 1.4), matWood);
  const lampMesh = b.addMesh("LanternLamp", createBoxGeom(0.32, 0.36, 0.32, 2.95), matLantern);

  const roots: number[] = [];
  roots.push(b.addNode({ name: "Ground", mesh: groundMesh }));
  roots.push(b.addNode({ name: "Path", mesh: pathMesh }));
  roots.push(b.addNode({ name: "CottageMain", mesh: cottageBodyMesh, translation: [-4.5, 0, -5.5] }));
  roots.push(b.addNode({ name: "CottageMainRoof", mesh: cottageRoofMesh, translation: [-4.5, 0, -5.5] }));
  roots.push(b.addNode({ name: "CottageMainDoor", mesh: doorMesh, translation: [-4.5, 0, -3.38] }));

  roots.push(b.addNode({ name: "CottageEast", mesh: cottageBodyMesh, translation: [6.2, 0, -6.5], rotation: eulerYQuat(-18) }));
  roots.push(b.addNode({ name: "CottageEastRoof", mesh: cottageRoofMesh, translation: [6.2, 0, -6.5], rotation: eulerYQuat(-18) }));

  // Stylized village trees
  const treeCoords: Array<[number, number, number]> = [
    [-7.5, 0, -1.5],
    [5.8, 0, -0.5],
    [-2.5, 0, -10.5],
    [3.5, 0, -11.0],
    [-9.5, 0, -8.5]
  ];
  treeCoords.forEach(([x, y, z], idx) => {
    roots.push(b.addNode({ name: `TreeTrunk_${idx}`, mesh: trunkMesh, translation: [x, y, z] }));
    roots.push(b.addNode({ name: `TreeCanopy_${idx}`, mesh: canopyMesh, translation: [x, y, z] }));
  });

  // Village lanterns flanking the path
  roots.push(b.addNode({ name: "LanternLeftPost", mesh: postMesh, translation: [-1.8, 0, 1.8] }));
  roots.push(b.addNode({ name: "LanternLeftLamp", mesh: lampMesh, translation: [-1.8, 0, 1.8] }));
  roots.push(b.addNode({ name: "LanternRightPost", mesh: postMesh, translation: [1.8, 0, -2.5] }));
  roots.push(b.addNode({ name: "LanternRightLamp", mesh: lampMesh, translation: [1.8, 0, -2.5] }));

  return b.buildGlb(roots);
}

function buildCrateGlb(): Uint8Array {
  const b = new GlbBuilder();
  const mat = b.addMaterial("crate_wood", [0.64, 0.44, 0.24, 1], 0.85, 0.05);
  const mesh = b.addMesh("Crate", createBoxGeom(0.75, 0.75, 0.75, 0.375), mat);
  const node = b.addNode({ name: "CrateRoot", mesh });
  return b.buildGlb([node]);
}

function writeAndRecord(
  lockAssets: Record<string, AssetLockEntry>,
  meta: Omit<AssetLockEntry, "sha256" | "size">,
  bytes: Uint8Array
): void {
  const fullPath = path.join(FIXTURES, meta.path);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, bytes);
  const sha256 = sha256Bytes(bytes);
  lockAssets[`${meta.id}@${meta.version}`] = {
    ...meta,
    sha256,
    size: bytes.byteLength
  };
}

function main() {
  fs.mkdirSync(path.join(FIXTURES, "assets"), { recursive: true });
  fs.mkdirSync(path.join(FIXTURES, "audio"), { recursive: true });
  fs.mkdirSync(path.join(FIXTURES, "visemes"), { recursive: true });
  fs.mkdirSync(path.join(FIXTURES, "actors"), { recursive: true });
  fs.mkdirSync(path.join(FIXTURES, "malformed"), { recursive: true });

  const lockAssets: Record<string, AssetLockEntry> = {};

  // 1. Binary GLB models & rigged actors
  writeAndRecord(
    lockAssets,
    {
      id: "village",
      version: "1",
      kind: "model",
      path: "assets/village.glb",
      license: "MIT",
      author: "Omega HTML6 Contributors",
      compatibleThemes: ["semiflat", "anime", "painterly", "monoline", "clay", "pbr"],
      materialProfile: "stylized",
      bounds: { min: [-22, -0.2, -22], max: [22, 5.7, 22] },
      provenance: "Procedurally generated MIT-licensed binary GLB fixture"
    },
    buildVillageGlb()
  );

  writeAndRecord(
    lockAssets,
    {
      id: "hero",
      version: "1",
      kind: "actor",
      path: "assets/hero.glb",
      license: "MIT",
      author: "Omega HTML6 Contributors",
      compatibleThemes: ["semiflat", "anime", "painterly", "monoline", "clay", "pbr"],
      rigProfile: "humanoid-v1",
      materialProfile: "stylized",
      bounds: { min: [-0.4, 0, -0.25], max: [0.4, 1.72, 0.25] },
      provenance: "Procedurally generated MIT-licensed rigged humanoid GLB with idle/walk/wave clips & morphs"
    },
    buildHumanoidActorGlb("hero", [0.22, 0.45, 0.78, 1], [0.85, 0.32, 0.28, 1])
  );

  writeAndRecord(
    lockAssets,
    {
      id: "companion",
      version: "1",
      kind: "actor",
      path: "assets/companion.glb",
      license: "MIT",
      author: "Omega HTML6 Contributors",
      compatibleThemes: ["semiflat", "anime", "painterly", "monoline", "clay", "pbr"],
      rigProfile: "humanoid-v1",
      materialProfile: "stylized",
      bounds: { min: [-0.4, 0, -0.25], max: [0.4, 1.72, 0.25] },
      provenance: "Procedurally generated MIT-licensed second humanoid actor GLB"
    },
    buildHumanoidActorGlb("companion", [0.18, 0.62, 0.48, 1], [0.92, 0.74, 0.26, 1])
  );

  writeAndRecord(
    lockAssets,
    {
      id: "crate",
      version: "1",
      kind: "model",
      path: "assets/crate.glb",
      license: "MIT",
      author: "Omega HTML6 Contributors",
      compatibleThemes: ["semiflat", "anime", "painterly", "monoline", "clay", "pbr"],
      materialProfile: "stylized",
      bounds: { min: [-0.375, 0, -0.375], max: [0.375, 0.75, 0.375] },
      provenance: "Procedurally generated MIT-licensed prop GLB"
    },
    buildCrateGlb()
  );

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c ^= bytes[i]!;
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length, false);
  out[4] = type.charCodeAt(0);
  out[5] = type.charCodeAt(1);
  out[6] = type.charCodeAt(2);
  out[7] = type.charCodeAt(3);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)), false);
  return out;
}

function buildSkyMattePng(width = 256, height = 144): Uint8Array {
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowOff = y * (1 + width * 4);
    raw[rowOff] = 0; // filter None
    const v = y / Math.max(1, height - 1);
    for (let x = 0; x < width; x++) {
      const u = x / Math.max(1, width - 1);
      // Warm dusk sky gradient with layered mountain silhouettes
      const ridge1 = 0.62 + Math.sin(u * Math.PI * 3.0) * 0.08 + Math.cos(u * Math.PI * 7.0) * 0.03;
      const ridge2 = 0.74 + Math.sin(u * Math.PI * 5.0 + 1.2) * 0.05;
      let r: number;
      let g: number;
      let b: number;
      if (v > ridge2) {
        r = 34;
        g = 46;
        b = 64;
      } else if (v > ridge1) {
        r = 68;
        g = 78;
        b = 112;
      } else {
        const t = Math.min(1, v / 0.68);
        r = Math.round(48 + t * 204);
        g = Math.round(88 + t * 116);
        b = Math.round(168 - t * 38);
      }
      const px = rowOff + 1 + x * 4;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = 255;
    }
  }

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = new Uint8Array(zlib.deflateSync(raw));
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const c1 = pngChunk("IHDR", ihdr);
  const c2 = pngChunk("IDAT", idat);
  const c3 = pngChunk("IEND", new Uint8Array(0));
  const out = new Uint8Array(sig.length + c1.length + c2.length + c3.length);
  let off = 0;
  for (const part of [sig, c1, c2, c3]) {
    out.set(part, off);
    off += part.length;
  }
  return out;
}

  // 1b. Procedural matte painting PNG texture
  writeAndRecord(
    lockAssets,
    {
      id: "sky-matte",
      version: "1",
      kind: "texture",
      path: "assets/sky-matte.png",
      license: "MIT",
      author: "Omega HTML6 Contributors",
      compatibleThemes: ["semiflat", "anime", "painterly", "monoline", "clay", "pbr"],
      provenance: "Procedurally generated MIT-licensed 2.5D matte backdrop PNG"
    },
    buildSkyMattePng(256, 144)
  );

  // 2. 48 kHz WAV audio stems
  writeAndRecord(
    lockAssets,
    { id: "line01", version: "1", kind: "audio", path: "audio/line01.wav", license: "MIT", provenance: "Synthesized 48kHz PCM16 dialogue stem" },
    synthesizeSpeechStemWav(3.5, 175, 101)
  );
  writeAndRecord(
    lockAssets,
    { id: "line02", version: "1", kind: "audio", path: "audio/line02.wav", license: "MIT", provenance: "Synthesized 48kHz PCM16 dialogue stem" },
    synthesizeSpeechStemWav(4.0, 235, 202)
  );
  writeAndRecord(
    lockAssets,
    { id: "line03", version: "1", kind: "audio", path: "audio/line03.wav", license: "MIT", provenance: "Synthesized 48kHz PCM16 dialogue stem" },
    synthesizeSpeechStemWav(4.5, 180, 303)
  );
  writeAndRecord(
    lockAssets,
    { id: "line04", version: "1", kind: "audio", path: "audio/line04.wav", license: "MIT", provenance: "Synthesized 48kHz PCM16 dialogue stem" },
    synthesizeSpeechStemWav(4.0, 240, 404)
  );
  writeAndRecord(
    lockAssets,
    { id: "music-theme", version: "1", kind: "audio", path: "audio/music-theme.wav", license: "MIT", provenance: "Synthesized 48kHz PCM16 musical score" },
    synthesizeMusicBedWav(16.0, 220)
  );
  writeAndRecord(
    lockAssets,
    { id: "ambience-village", version: "1", kind: "audio", path: "audio/ambience-village.wav", license: "MIT", provenance: "Synthesized 48kHz PCM16 village breeze ambience" },
    synthesizeAmbienceWav(12.0, 99)
  );

  // 3. Viseme timing tracks (English + explicit manual Manipuri timing)
  const visemeEn = JSON.stringify(
    {
      lang: "en",
      mouthCues: [
        { start: 0.0, end: 0.25, value: "X" },
        { start: 0.25, end: 0.6, value: "D" },
        { start: 0.6, end: 0.95, value: "B" },
        { start: 0.95, end: 1.4, value: "C" },
        { start: 1.4, end: 1.9, value: "E" },
        { start: 1.9, end: 2.6, value: "D" },
        { start: 2.6, end: 3.1, value: "F" },
        { start: 3.1, end: 3.5, value: "X" }
      ]
    },
    null,
    2
  );
  writeAndRecord(
    lockAssets,
    { id: "viseme-line01", version: "1", kind: "visemes", path: "visemes/line01.json", license: "MIT", provenance: "Rhubarb-compatible viseme cues" },
    new TextEncoder().encode(visemeEn)
  );

  const visemeMni = JSON.stringify(
    {
      lang: "mni",
      mouthCues: [
        { start: 0.0, end: 0.3, value: "X" },
        { start: 0.3, end: 0.9, value: "C" },
        { start: 0.9, end: 1.6, value: "E" },
        { start: 1.6, end: 2.5, value: "D" },
        { start: 2.5, end: 3.4, value: "B" },
        { start: 3.4, end: 4.0, value: "X" }
      ]
    },
    null,
    2
  );
  writeAndRecord(
    lockAssets,
    { id: "viseme-line02-mni", version: "1", kind: "visemes", path: "visemes/line02-mni.json", license: "MIT", provenance: "Explicit manual viseme cues for Manipuri/Meitei Mayek" },
    new TextEncoder().encode(visemeMni)
  );

  // 4. Actor manifests
  const makeActorManifest = (id: string): ActorManifest => ({
    id,
    version: "1",
    rig: `asset:${id}@1`,
    skeleton: {
      profile: "humanoid-v1",
      bones: {
        Hips: "Hips",
        Spine: "Spine",
        Head: "Head",
        LeftUpperArm: "LeftUpperArm",
        RightUpperArm: "RightUpperArm",
        LeftUpperLeg: "LeftUpperLeg",
        RightUpperLeg: "RightUpperLeg"
      }
    },
    clips: [
      { name: "idle", duration: 2.0, loop: true },
      { name: "walk", duration: 1.0, loop: true },
      { name: "wave", duration: 1.4, loop: true }
    ],
    morphTargets: ["jawOpen", "smile"],
    voice: { id: `${id}-voice`, supportedLanguages: ["en"] },
    costumes: ["default"],
    scale: 1,
    bounds: { min: [-0.4, 0, -0.25], max: [0.4, 1.72, 0.25] },
    license: "MIT"
  });
  fs.writeFileSync(path.join(FIXTURES, "actors/hero.manifest.json"), JSON.stringify(makeActorManifest("hero"), null, 2) + "\n");
  fs.writeFileSync(path.join(FIXTURES, "actors/companion.manifest.json"), JSON.stringify(makeActorManifest("companion"), null, 2) + "\n");

  // 5. Write assets.lock.json
  const lockfile: AssetLockfile = { schemaVersion: "0.1.0", assets: lockAssets };
  fs.writeFileSync(path.join(FIXTURES, "assets.lock.json"), JSON.stringify(lockfile, null, 2) + "\n");

  // 6. Malformed security & fuzz fixtures
  fs.writeFileSync(
    path.join(FIXTURES, "malformed/broken.html"),
    `<h6-film id="bad" fps="0" width="-10" height="10"><h6-scene id="s1" duration="-5s"><h6-actor id="a" bogus="1" src="https://evil.example/a.glb"></h6-actor></h6-scene></h6-film>`
  );
  const zipSlipBytes = zipSync({
    "../escape.txt": new TextEncoder().encode("escaped")
  });
  fs.writeFileSync(path.join(FIXTURES, "malformed/zip-slip.aiv"), zipSlipBytes);

  // Highly compressible 4 MiB zeros -> tiny zip demonstrating ratio bomb defense
  const zeros = new Uint8Array(4 * 1024 * 1024);
  const bombBytes = zipSync({ "manifest.json": [zeros, { level: 9 }] });
  fs.writeFileSync(path.join(FIXTURES, "malformed/ratio-bomb.aiv"), bombBytes);

  console.log(`Generated ${Object.keys(lockAssets).length} MIT fixtures and lockfile in fixtures/`);
}

main();
