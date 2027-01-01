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

function createBoxGeom(w: number, h: number, d: number, yOffset = 0, xOffset = 0, zOffset = 0): MeshGeom {
  const hw = w / 2;
  const hh = h / 2;
  const hd = d / 2;
  const xc = xOffset;
  const yc = yOffset;
  const zc = zOffset;
  const faces: Array<{ n: [number, number, number]; v: Array<[number, number, number]> }> = [
    { n: [0, 0, 1], v: [[xc - hw, yc - hh, zc + hd], [xc + hw, yc - hh, zc + hd], [xc + hw, yc + hh, zc + hd], [xc - hw, yc + hh, zc + hd]] },
    { n: [0, 0, -1], v: [[xc + hw, yc - hh, zc - hd], [xc - hw, yc - hh, zc - hd], [xc - hw, yc + hh, zc - hd], [xc + hw, yc + hh, zc - hd]] },
    { n: [0, 1, 0], v: [[xc - hw, yc + hh, zc + hd], [xc + hw, yc + hh, zc + hd], [xc + hw, yc + hh, zc - hd], [xc - hw, yc + hh, zc - hd]] },
    { n: [0, -1, 0], v: [[xc - hw, yc - hh, zc - hd], [xc + hw, yc - hh, zc - hd], [xc + hw, yc - hh, zc + hd], [xc - hw, yc - hh, zc + hd]] },
    { n: [1, 0, 0], v: [[xc + hw, yc - hh, zc + hd], [xc + hw, yc - hh, zc - hd], [xc + hw, yc + hh, zc - hd], [xc + hw, yc + hh, zc + hd]] },
    { n: [-1, 0, 0], v: [[xc - hw, yc - hh, zc - hd], [xc - hw, yc - hh, zc + hd], [xc - hw, yc + hh, zc + hd], [xc - hw, yc + hh, zc - hd]] }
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

function createCylinderGeom(
  radiusBottom: number,
  radiusTop: number,
  height: number,
  segments = 12,
  yOffset = 0
): MeshGeom {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  const hh = height / 2;
  const slopeY = (radiusBottom - radiusTop) / Math.max(1e-4, height);

  // Side quads
  for (let i = 0; i <= segments; i++) {
    const theta = (i / segments) * Math.PI * 2;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const nLen = Math.hypot(c, slopeY, s);
    const nx = c / nLen;
    const ny = slopeY / nLen;
    const nz = s / nLen;
    positions.push(c * radiusBottom, yOffset - hh, s * radiusBottom);
    normals.push(nx, ny, nz);
    positions.push(c * radiusTop, yOffset + hh, s * radiusTop);
    normals.push(nx, ny, nz);
  }
  for (let i = 0; i < segments; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, c, b, b, c, d);
  }

  // Top cap
  if (radiusTop > 1e-4) {
    const topCenter = positions.length / 3;
    positions.push(0, yOffset + hh, 0);
    normals.push(0, 1, 0);
    for (let i = 0; i <= segments; i++) {
      const theta = (i / segments) * Math.PI * 2;
      positions.push(Math.cos(theta) * radiusTop, yOffset + hh, Math.sin(theta) * radiusTop);
      normals.push(0, 1, 0);
    }
    for (let i = 0; i < segments; i++) {
      indices.push(topCenter, topCenter + 1 + i + 1, topCenter + 1 + i);
    }
  }

  // Bottom cap
  if (radiusBottom > 1e-4) {
    const botCenter = positions.length / 3;
    positions.push(0, yOffset - hh, 0);
    normals.push(0, -1, 0);
    for (let i = 0; i <= segments; i++) {
      const theta = (i / segments) * Math.PI * 2;
      positions.push(Math.cos(theta) * radiusBottom, yOffset - hh, Math.sin(theta) * radiusBottom);
      normals.push(0, -1, 0);
    }
    for (let i = 0; i < segments; i++) {
      indices.push(botCenter, botCenter + 1 + i, botCenter + 1 + i + 1);
    }
  }

  return { positions, normals, indices };
}

function createSphereGeom(radius: number, widthSeg = 14, heightSeg = 10, yOffset = 0): MeshGeom {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  for (let iy = 0; iy <= heightSeg; iy++) {
    const v = iy / heightSeg;
    const phi = v * Math.PI;
    for (let ix = 0; ix <= widthSeg; ix++) {
      const u = ix / widthSeg;
      const theta = u * Math.PI * 2;
      const nx = -Math.cos(theta) * Math.sin(phi);
      const ny = Math.cos(phi);
      const nz = Math.sin(theta) * Math.sin(phi);
      positions.push(nx * radius, ny * radius + yOffset, nz * radius);
      normals.push(nx, ny, nz);
    }
  }
  const stride = widthSeg + 1;
  for (let iy = 0; iy < heightSeg; iy++) {
    for (let ix = 0; ix < widthSeg; ix++) {
      const a = iy * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  return { positions, normals, indices };
}

function createGableRoofGeom(width: number, height: number, depth: number, yBase = 0): MeshGeom {
  const hw = width / 2;
  const hd = depth / 2;
  const y0 = yBase;
  const y1 = yBase + height;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];

  const pushTri = (a: [number, number, number], b: [number, number, number], c: [number, number, number]) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    const base = positions.length / 3;
    for (const p of [a, b, c]) {
      positions.push(p[0], p[1], p[2]);
      normals.push(nx / len, ny / len, nz / len);
    }
    indices.push(base, base + 1, base + 2);
  };

  // Left roof slope
  pushTri([-hw, y0, hd], [0, y1, hd], [0, y1, -hd]);
  pushTri([-hw, y0, hd], [0, y1, -hd], [-hw, y0, -hd]);
  // Right roof slope
  pushTri([0, y1, hd], [hw, y0, hd], [hw, y0, -hd]);
  pushTri([0, y1, hd], [hw, y0, -hd], [0, y1, -hd]);
  // Front & back gable triangles
  pushTri([-hw, y0, hd], [hw, y0, hd], [0, y1, hd]);
  pushTri([hw, y0, -hd], [-hw, y0, -hd], [0, y1, -hd]);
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
      componentType: 5126,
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
      componentType: 5123,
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
    jsonChunk.fill(0x20, jsonRaw.byteLength);

    const totalLen = 12 + 8 + jsonChunk.byteLength + 8 + binBuffer.byteLength;
    const out = new Uint8Array(totalLen);
    const view = new DataView(out.buffer);
    view.setUint32(0, 0x46546c67, true);
    view.setUint32(4, 2, true);
    view.setUint32(8, totalLen, true);
    view.setUint32(12, jsonChunk.byteLength, true);
    view.setUint32(16, 0x4e4f534a, true);
    out.set(jsonChunk, 20);
    const binHeaderPos = 20 + jsonChunk.byteLength;
    view.setUint32(binHeaderPos, binBuffer.byteLength, true);
    view.setUint32(binHeaderPos + 4, 0x004e4942, true);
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

/**
 * Builds an articulated stylized humanoid actor GLB with smooth rounded head, eyes,
 * scarf/cape secondary motion node, upper/lower limbs, hands, feet, 5 facial morph targets
 * (jawOpen, smile, frown, browUp, browDown), and idle/walk/wave skeletal animation clips.
 */
function buildHumanoidActorGlb(
  name: string,
  outfitRgba: [number, number, number, number],
  accentRgba: [number, number, number, number]
): Uint8Array {
  const b = new GlbBuilder();
  const matOutfit = b.addMaterial(`${name}_outfit`, outfitRgba, 0.7, 0.05);
  const matAccent = b.addMaterial(`${name}_accent`, accentRgba, 0.62, 0.12);
  const matSkin = b.addMaterial(`${name}_skin`, [0.93, 0.77, 0.63, 1], 0.66, 0.0);
  const matHair = b.addMaterial(`${name}_hair`, [0.16, 0.13, 0.2, 1], 0.78, 0.06);
  const matEye = b.addMaterial(`${name}_eye`, [0.09, 0.1, 0.14, 1], 0.15, 0.2);
  const matBoots = b.addMaterial(`${name}_boots`, [0.26, 0.18, 0.12, 1], 0.72, 0.1);

  const torsoMesh = b.addMesh("Torso", createCylinderGeom(0.22, 0.24, 0.54, 12, 0.27), matOutfit);
  const beltMesh = b.addMesh("Belt", createCylinderGeom(0.235, 0.235, 0.09, 12, 0.06), matBoots);
  const neckMesh = b.addMesh("Neck", createCylinderGeom(0.065, 0.06, 0.1, 10, 0.04), matSkin);
  const scarfMesh = b.addMesh("Scarf", createBoxGeom(0.22, 0.36, 0.05, -0.18, 0, -0.14), matAccent);

  // Rounded stylized head with 5 expressive morph targets
  const headGeom = createSphereGeom(0.165, 14, 10, 0.17);
  const vertCount = headGeom.positions.length / 3;
  const jawDelta = new Array<number>(vertCount * 3).fill(0);
  const smileDelta = new Array<number>(vertCount * 3).fill(0);
  const frownDelta = new Array<number>(vertCount * 3).fill(0);
  const browUpDelta = new Array<number>(vertCount * 3).fill(0);
  const browDownDelta = new Array<number>(vertCount * 3).fill(0);

  for (let i = 0; i < vertCount; i++) {
    const x = headGeom.positions[i * 3]!;
    const y = headGeom.positions[i * 3 + 1]!;
    const z = headGeom.positions[i * 3 + 2]!;
    if (y < 0.13 && z > 0.02) {
      jawDelta[i * 3 + 1] = -0.045;
      smileDelta[i * 3 + 0] = x * 0.14;
      smileDelta[i * 3 + 1] = 0.02;
      frownDelta[i * 3 + 1] = -0.022;
    }
    if (y > 0.21 && z > 0.03) {
      browUpDelta[i * 3 + 1] = 0.024;
      browDownDelta[i * 3 + 1] = -0.022;
    }
  }
  headGeom.morphDeltas = {
    jawOpen: jawDelta,
    smile: smileDelta,
    frown: frownDelta,
    browUp: browUpDelta,
    browDown: browDownDelta
  };

  const headMesh = b.addMesh("Head", headGeom, matSkin);
  const hairCapMesh = b.addMesh("HairCap", createSphereGeom(0.176, 12, 8, 0.22), matHair);
  const eyeMesh = b.addMesh("Eye", createSphereGeom(0.024, 8, 6, 0), matEye);

  const upperArmMesh = b.addMesh("UpperArm", createCylinderGeom(0.058, 0.068, 0.27, 10, -0.135), matAccent);
  const lowerArmMesh = b.addMesh("LowerArm", createCylinderGeom(0.048, 0.056, 0.25, 10, -0.125), matOutfit);
  const handMesh = b.addMesh("Hand", createSphereGeom(0.052, 8, 6, -0.04), matSkin);

  const upperLegMesh = b.addMesh("UpperLeg", createCylinderGeom(0.072, 0.088, 0.37, 10, -0.185), matHair);
  const lowerLegMesh = b.addMesh("LowerLeg", createCylinderGeom(0.058, 0.072, 0.35, 10, -0.175), matBoots);
  const footMesh = b.addMesh("Foot", createBoxGeom(0.11, 0.07, 0.2, -0.035, 0, 0.045), matBoots);

  const leftEye = b.addNode({ name: "LeftEye", mesh: eyeMesh, translation: [-0.058, 0.19, 0.142] });
  const rightEye = b.addNode({ name: "RightEye", mesh: eyeMesh, translation: [0.058, 0.19, 0.142] });
  const hairNode = b.addNode({ name: "Hair", mesh: hairCapMesh });
  const headNode = b.addNode({
    name: "Head",
    mesh: headMesh,
    translation: [0, 0.08, 0],
    children: [hairNode, leftEye, rightEye]
  });
  const neckNode = b.addNode({ name: "Neck", mesh: neckMesh, translation: [0, 0.54, 0], children: [headNode] });
  const scarfNode = b.addNode({ name: "Scarf", mesh: scarfMesh, translation: [0, 0.5, 0] });
  const beltNode = b.addNode({ name: "Belt", mesh: beltMesh });

  const leftHand = b.addNode({ name: "LeftHand", mesh: handMesh, translation: [0, -0.25, 0] });
  const leftLowerArm = b.addNode({ name: "LeftLowerArm", mesh: lowerArmMesh, translation: [0, -0.27, 0], children: [leftHand] });
  const leftUpperArm = b.addNode({ name: "LeftUpperArm", mesh: upperArmMesh, translation: [-0.29, 0.5, 0], children: [leftLowerArm] });

  const rightHand = b.addNode({ name: "RightHand", mesh: handMesh, translation: [0, -0.25, 0] });
  const rightLowerArm = b.addNode({ name: "RightLowerArm", mesh: lowerArmMesh, translation: [0, -0.27, 0], children: [rightHand] });
  const rightUpperArm = b.addNode({ name: "RightUpperArm", mesh: upperArmMesh, translation: [0.29, 0.5, 0], children: [rightLowerArm] });

  const spine = b.addNode({
    name: "Spine",
    mesh: torsoMesh,
    translation: [0, 0.78, 0],
    children: [beltNode, neckNode, scarfNode, leftUpperArm, rightUpperArm]
  });

  const leftFoot = b.addNode({ name: "LeftFoot", mesh: footMesh, translation: [0, -0.35, 0] });
  const leftLowerLeg = b.addNode({ name: "LeftLowerLeg", mesh: lowerLegMesh, translation: [0, -0.37, 0], children: [leftFoot] });
  const leftUpperLeg = b.addNode({ name: "LeftUpperLeg", mesh: upperLegMesh, translation: [-0.12, 0.79, 0], children: [leftLowerLeg] });

  const rightFoot = b.addNode({ name: "RightFoot", mesh: footMesh, translation: [0, -0.35, 0] });
  const rightLowerLeg = b.addNode({ name: "RightLowerLeg", mesh: lowerLegMesh, translation: [0, -0.37, 0], children: [rightFoot] });
  const rightUpperLeg = b.addNode({ name: "RightUpperLeg", mesh: upperLegMesh, translation: [0.12, 0.79, 0], children: [rightLowerLeg] });

  const hips = b.addNode({
    name: "Hips",
    translation: [0, 0, 0],
    children: [spine, leftUpperLeg, rightUpperLeg]
  });

  // Animation clip 1: "idle"
  const idleTimes = b.addFloatAccessor([0, 1.0, 2.0], "SCALAR", true);
  const idleHipsTrans = b.addFloatAccessor([0, 0, 0, 0, 0.028, 0, 0, 0, 0], "VEC3");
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

  // Animation clip 2: "walk" (full articulated stride + knee & elbow bends)
  const walkTimes = b.addFloatAccessor([0, 0.25, 0.5, 0.75, 1.0], "SCALAR", true);
  const legSwingA = b.addFloatAccessor(
    [...eulerXQuat(26), ...eulerXQuat(0), ...eulerXQuat(-24), ...eulerXQuat(0), ...eulerXQuat(26)],
    "VEC4"
  );
  const legSwingB = b.addFloatAccessor(
    [...eulerXQuat(-24), ...eulerXQuat(0), ...eulerXQuat(26), ...eulerXQuat(0), ...eulerXQuat(-24)],
    "VEC4"
  );
  const kneeBendA = b.addFloatAccessor(
    [...eulerXQuat(6), ...eulerXQuat(22), ...eulerXQuat(12), ...eulerXQuat(4), ...eulerXQuat(6)],
    "VEC4"
  );
  const kneeBendB = b.addFloatAccessor(
    [...eulerXQuat(12), ...eulerXQuat(4), ...eulerXQuat(6), ...eulerXQuat(22), ...eulerXQuat(12)],
    "VEC4"
  );
  const elbowBend = b.addFloatAccessor(
    [...eulerXQuat(-18), ...eulerXQuat(-12), ...eulerXQuat(-20), ...eulerXQuat(-12), ...eulerXQuat(-18)],
    "VEC4"
  );
  const walkBounce = b.addFloatAccessor([0, 0, 0, 0, 0.045, 0, 0, 0, 0, 0, 0.045, 0, 0, 0, 0], "VEC3");
  b.animations.push({
    name: "walk",
    samplers: [
      { input: walkTimes, output: legSwingA, interpolation: "LINEAR" },
      { input: walkTimes, output: legSwingB, interpolation: "LINEAR" },
      { input: walkTimes, output: walkBounce, interpolation: "LINEAR" },
      { input: walkTimes, output: kneeBendA, interpolation: "LINEAR" },
      { input: walkTimes, output: kneeBendB, interpolation: "LINEAR" },
      { input: walkTimes, output: elbowBend, interpolation: "LINEAR" }
    ],
    channels: [
      { sampler: 0, target: { node: leftUpperLeg, path: "rotation" } },
      { sampler: 1, target: { node: rightUpperLeg, path: "rotation" } },
      { sampler: 3, target: { node: leftLowerLeg, path: "rotation" } },
      { sampler: 4, target: { node: rightLowerLeg, path: "rotation" } },
      { sampler: 1, target: { node: leftUpperArm, path: "rotation" } },
      { sampler: 0, target: { node: rightUpperArm, path: "rotation" } },
      { sampler: 5, target: { node: leftLowerArm, path: "rotation" } },
      { sampler: 5, target: { node: rightLowerArm, path: "rotation" } },
      { sampler: 2, target: { node: hips, path: "translation" } }
    ]
  });

  // Animation clip 3: "wave" (upper arm raised + forearm wave)
  const waveTimes = b.addFloatAccessor([0, 0.35, 0.7, 1.05, 1.4], "SCALAR", true);
  const waveUpperRot = b.addFloatAccessor(
    [...eulerZQuat(125), ...eulerZQuat(142), ...eulerZQuat(122), ...eulerZQuat(142), ...eulerZQuat(125)],
    "VEC4"
  );
  const waveLowerRot = b.addFloatAccessor(
    [...eulerZQuat(18), ...eulerZQuat(-20), ...eulerZQuat(18), ...eulerZQuat(-20), ...eulerZQuat(18)],
    "VEC4"
  );
  b.animations.push({
    name: "wave",
    samplers: [
      { input: waveTimes, output: waveUpperRot, interpolation: "LINEAR" },
      { input: waveTimes, output: waveLowerRot, interpolation: "LINEAR" }
    ],
    channels: [
      { sampler: 0, target: { node: rightUpperArm, path: "rotation" } },
      { sampler: 1, target: { node: rightLowerArm, path: "rotation" } }
    ]
  });

  return b.buildGlb([hips]);
}

function buildVillageGlb(): Uint8Array {
  const b = new GlbBuilder();
  const matGrass = b.addMaterial("meadow_grass", [0.3, 0.54, 0.27, 1], 0.9, 0.0);
  const matHill = b.addMaterial("distant_hill", [0.24, 0.44, 0.26, 1], 0.92, 0.0);
  const matPath = b.addMaterial("cobble_path", [0.68, 0.61, 0.5, 1], 0.88, 0.0);
  const matWall = b.addMaterial("cottage_wall", [0.93, 0.89, 0.8, 1], 0.84, 0.0);
  const matRoof = b.addMaterial("terracotta_roof", [0.76, 0.29, 0.2, 1], 0.76, 0.05);
  const matStone = b.addMaterial("chimney_stone", [0.52, 0.5, 0.48, 1], 0.88, 0.04);
  const matWood = b.addMaterial("timber_wood", [0.38, 0.24, 0.14, 1], 0.85, 0.0);
  const matLeaves = b.addMaterial("pine_leaves", [0.15, 0.42, 0.22, 1], 0.82, 0.0);
  const matLantern = b.addMaterial("warm_lantern", [1.0, 0.88, 0.45, 1], 0.22, 0.1);

  const groundMesh = b.addMesh("Ground", createBoxGeom(48, 0.2, 48, -0.1), matGrass);
  const hillMesh = b.addMesh("Hill", createSphereGeom(9.5, 12, 8, -4.5), matHill);
  const pathMesh = b.addMesh("Path", createBoxGeom(2.6, 0.05, 24, 0.025), matPath);
  const cottageBodyMesh = b.addMesh("CottageBody", createBoxGeom(5.2, 3.1, 4.2, 1.55), matWall);
  const cottageRoofMesh = b.addMesh("CottageRoof", createGableRoofGeom(5.9, 1.9, 4.8, 3.1), matRoof);
  const chimneyMesh = b.addMesh("Chimney", createBoxGeom(0.65, 1.7, 0.65, 4.35, 1.4, -0.9), matStone);
  const doorMesh = b.addMesh("Door", createBoxGeom(1.0, 2.0, 0.16, 1.0), matWood);
  const windowMesh = b.addMesh("WarmWindow", createBoxGeom(0.85, 0.85, 0.12, 1.75), matLantern);
  const trunkMesh = b.addMesh("Trunk", createCylinderGeom(0.24, 0.16, 2.1, 10, 1.05), matWood);
  const coneLowMesh = b.addMesh("PineLow", createCylinderGeom(1.55, 0.2, 2.2, 10, 2.6), matLeaves);
  const coneHighMesh = b.addMesh("PineHigh", createCylinderGeom(1.1, 0.02, 1.9, 10, 4.0), matLeaves);
  const postMesh = b.addMesh("LanternPost", createCylinderGeom(0.08, 0.07, 2.8, 8, 1.4), matWood);
  const lampMesh = b.addMesh("LanternLamp", createSphereGeom(0.22, 10, 8, 2.95), matLantern);
  const fencePostMesh = b.addMesh("FencePost", createBoxGeom(0.14, 1.0, 0.14, 0.5), matWood);
  const fenceRailMesh = b.addMesh("FenceRail", createBoxGeom(0.08, 0.1, 2.4, 0.72), matWood);

  const roots: number[] = [];
  roots.push(b.addNode({ name: "Ground", mesh: groundMesh }));
  roots.push(b.addNode({ name: "Path", mesh: pathMesh }));
  roots.push(b.addNode({ name: "HillWest", mesh: hillMesh, translation: [-16, 0, -18] }));
  roots.push(b.addNode({ name: "HillEast", mesh: hillMesh, translation: [17, 0, -19] }));

  // Main cottage with gabled roof, chimney, door & warm lit windows
  roots.push(b.addNode({ name: "CottageMain", mesh: cottageBodyMesh, translation: [-4.5, 0, -5.5] }));
  roots.push(b.addNode({ name: "CottageMainRoof", mesh: cottageRoofMesh, translation: [-4.5, 0, -5.5] }));
  roots.push(b.addNode({ name: "CottageMainChimney", mesh: chimneyMesh, translation: [-4.5, 0, -5.5] }));
  roots.push(b.addNode({ name: "CottageMainDoor", mesh: doorMesh, translation: [-4.5, 0, -3.38] }));
  roots.push(b.addNode({ name: "CottageMainWinL", mesh: windowMesh, translation: [-6.0, 0, -3.38] }));
  roots.push(b.addNode({ name: "CottageMainWinR", mesh: windowMesh, translation: [-3.0, 0, -3.38] }));

  // East cottage
  roots.push(b.addNode({ name: "CottageEast", mesh: cottageBodyMesh, translation: [6.2, 0, -6.5], rotation: eulerYQuat(-18) }));
  roots.push(b.addNode({ name: "CottageEastRoof", mesh: cottageRoofMesh, translation: [6.2, 0, -6.5], rotation: eulerYQuat(-18) }));
  roots.push(b.addNode({ name: "CottageEastChimney", mesh: chimneyMesh, translation: [6.2, 0, -6.5], rotation: eulerYQuat(-18) }));

  // Layered conical pine trees
  const treeCoords: Array<[number, number, number]> = [
    [-7.5, 0, -1.5],
    [5.8, 0, -0.5],
    [-2.5, 0, -10.5],
    [3.5, 0, -11.0],
    [-9.5, 0, -8.5],
    [9.8, 0, -4.5]
  ];
  treeCoords.forEach(([x, y, z], idx) => {
    roots.push(b.addNode({ name: `TreeTrunk_${idx}`, mesh: trunkMesh, translation: [x, y, z] }));
    roots.push(b.addNode({ name: `TreePineLow_${idx}`, mesh: coneLowMesh, translation: [x, y, z] }));
    roots.push(b.addNode({ name: `TreePineHigh_${idx}`, mesh: coneHighMesh, translation: [x, y, z] }));
  });

  // Village lanterns & wooden fence rails flanking the path
  roots.push(b.addNode({ name: "LanternLeftPost", mesh: postMesh, translation: [-1.8, 0, 1.8] }));
  roots.push(b.addNode({ name: "LanternLeftLamp", mesh: lampMesh, translation: [-1.8, 0, 1.8] }));
  roots.push(b.addNode({ name: "LanternRightPost", mesh: postMesh, translation: [1.8, 0, -2.5] }));
  roots.push(b.addNode({ name: "LanternRightLamp", mesh: lampMesh, translation: [1.8, 0, -2.5] }));
  for (let i = 0; i < 3; i++) {
    const z = 4.0 - i * 2.4;
    roots.push(b.addNode({ name: `FencePostL_${i}`, mesh: fencePostMesh, translation: [-2.1, 0, z] }));
    roots.push(b.addNode({ name: `FenceRailL_${i}`, mesh: fenceRailMesh, translation: [-2.1, 0, z - 1.2] }));
  }

  return b.buildGlb(roots);
}

function buildCrateGlb(): Uint8Array {
  const b = new GlbBuilder();
  const matWood = b.addMaterial("crate_wood", [0.64, 0.44, 0.24, 1], 0.85, 0.05);
  const matIron = b.addMaterial("crate_iron", [0.22, 0.24, 0.28, 1], 0.42, 0.72);
  const body = b.addMesh("CrateBody", createBoxGeom(0.72, 0.72, 0.72, 0.36), matWood);
  const bandTop = b.addMesh("CrateBandTop", createBoxGeom(0.76, 0.09, 0.76, 0.64), matIron);
  const bandBot = b.addMesh("CrateBandBot", createBoxGeom(0.76, 0.09, 0.76, 0.08), matIron);
  const nBody = b.addNode({ name: "CrateBody", mesh: body });
  const nTop = b.addNode({ name: "CrateBandTop", mesh: bandTop });
  const nBot = b.addNode({ name: "CrateBandBot", mesh: bandBot });
  const root = b.addNode({ name: "CrateRoot", children: [nBody, nTop, nBot] });
  return b.buildGlb([root]);
}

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
    raw[rowOff] = 0;
    const v = y / Math.max(1, height - 1);
    for (let x = 0; x < width; x++) {
      const u = x / Math.max(1, width - 1);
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
  ihdr[8] = 8;
  ihdr[9] = 6;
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

  // 1. Stylized articulated binary GLB models & rigged actors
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
      bounds: { min: [-24, -0.2, -24], max: [24, 6.0, 24] },
      provenance: "Procedurally generated MIT-licensed stylized village GLB (gabled cottages, chimneys, pine trees, lanterns, hills)"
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
      bounds: { min: [-0.42, 0, -0.25], max: [0.42, 1.76, 0.25] },
      provenance: "Procedurally generated MIT-licensed articulated humanoid GLB with full limbs, scarf secondary motion, 5 morphs & clips"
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
      bounds: { min: [-0.42, 0, -0.25], max: [0.42, 1.76, 0.25] },
      provenance: "Procedurally generated MIT-licensed articulated companion humanoid GLB"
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
      bounds: { min: [-0.38, 0, -0.38], max: [0.38, 0.76, 0.38] },
      provenance: "Procedurally generated MIT-licensed iron-banded wooden crate GLB"
    },
    buildCrateGlb()
  );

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

  // 3. Viseme timing tracks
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

  // 4. Full 15-bone humanoid actor manifests
  const makeActorManifest = (id: string): ActorManifest => ({
    id,
    version: "1",
    rig: `asset:${id}@1`,
    skeleton: {
      profile: "humanoid-v1",
      bones: {
        Hips: "Hips",
        Spine: "Spine",
        Neck: "Neck",
        Head: "Head",
        LeftUpperArm: "LeftUpperArm",
        LeftLowerArm: "LeftLowerArm",
        LeftHand: "LeftHand",
        RightUpperArm: "RightUpperArm",
        RightLowerArm: "RightLowerArm",
        RightHand: "RightHand",
        LeftUpperLeg: "LeftUpperLeg",
        LeftLowerLeg: "LeftLowerLeg",
        LeftFoot: "LeftFoot",
        RightUpperLeg: "RightUpperLeg",
        RightLowerLeg: "RightLowerLeg",
        RightFoot: "RightFoot"
      }
    },
    clips: [
      { name: "idle", duration: 2.0, loop: true },
      { name: "walk", duration: 1.0, loop: true },
      { name: "wave", duration: 1.4, loop: true }
    ],
    morphTargets: ["jawOpen", "smile", "frown", "browUp", "browDown"],
    voice: { id: `${id}-voice`, supportedLanguages: ["en"] },
    costumes: ["default", "royal", "stealth", "crimson", "forest", "gold"],
    scale: 1,
    bounds: { min: [-0.42, 0, -0.25], max: [0.42, 1.76, 0.25] },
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

  const zeros = new Uint8Array(4 * 1024 * 1024);
  const bombBytes = zipSync({ "manifest.json": [zeros, { level: 9 }] });
  fs.writeFileSync(path.join(FIXTURES, "malformed/ratio-bomb.aiv"), bombBytes);

  console.log(`Generated ${Object.keys(lockAssets).length} high-detail MIT fixtures and lockfile in fixtures/`);
}

main();
