import * as THREE from "three";
import type { ThemePack } from "@omega/html6-themes";

let cachedToonGradient: THREE.DataTexture | undefined;

function getToonGradientTexture(): THREE.DataTexture {
  if (cachedToonGradient) return cachedToonGradient;
  const data = new Uint8Array([80, 80, 80, 255, 170, 170, 170, 255, 255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  cachedToonGradient = tex;
  return tex;
}

const COSTUME_TINTS: Record<string, string> = {
  royal: "#6d28d9",
  stealth: "#1e293b",
  crimson: "#dc2626",
  forest: "#15803d",
  gold: "#d97706"
};

function extractBaseColor(mat: THREE.Material): THREE.Color {
  const m = mat as THREE.MeshStandardMaterial;
  if (m.color && m.color instanceof THREE.Color) {
    return m.color.clone();
  }
  return new THREE.Color("#b8c2cc");
}

function extractBaseMap(mat: THREE.Material): THREE.Texture | null {
  const m = mat as THREE.MeshStandardMaterial;
  return m.map ?? null;
}

function disposeAppliedMaterials(node: THREE.Mesh): void {
  const prev = node.userData.__h6AppliedMaterials as THREE.Material[] | undefined;
  if (prev) {
    for (const m of prev) m.dispose();
    delete node.userData.__h6AppliedMaterials;
  }
}

/**
 * Applies a ThemePack's material profile cleanly to a Three.js object subtree.
 * Disposes previously generated theme materials & outlines before replacing them
 * so repeated live theme switching causes zero GPU memory leaks.
 */
export function applyThemeToObject(root: THREE.Object3D, theme: ThemePack, costume?: string): void {
  const costumeTintHex = costume && costume !== "default" ? COSTUME_TINTS[costume.toLowerCase()] : undefined;

  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    if (node.userData.__h6Outline === true) return;

    if (!node.userData.__h6OrigMaterial) {
      node.userData.__h6OrigMaterial = node.material;
    }

    // Dispose any previously generated theme materials to prevent GPU leaks
    disposeAppliedMaterials(node);

    // Remove & dispose previous outline child if present
    const prevOutline = node.children.find((c) => c.userData.__h6Outline === true);
    if (prevOutline) {
      node.remove(prevOutline);
      if (prevOutline instanceof THREE.Mesh) {
        (prevOutline.material as THREE.Material).dispose();
      }
    }

    const orig = node.userData.__h6OrigMaterial as THREE.Material | THREE.Material[];
    const created: THREE.Material[] = [];

    const convertSingle = (srcMat: THREE.Material): THREE.Material => {
      const color = extractBaseColor(srcMat);
      if (costumeTintHex && /outfit|torso|accent/i.test(srcMat.name || node.name)) {
        color.lerp(new THREE.Color(costumeTintHex), 0.65);
      }
      const map = extractBaseMap(srcMat);

      let next: THREE.Material;
      switch (theme.materialProfile) {
        case "toon": {
          next = new THREE.MeshToonMaterial({
            color,
            map,
            gradientMap: getToonGradientTexture()
          });
          break;
        }
        case "clay": {
          const clayColor = new THREE.Color("#c9b9aa").lerp(color, 0.15);
          next = new THREE.MeshStandardMaterial({
            color: clayColor,
            roughness: 0.92,
            metalness: 0.0
          });
          break;
        }
        case "monoline": {
          const paperColor = new THREE.Color("#f5f2eb").lerp(color, 0.2);
          next = new THREE.MeshLambertMaterial({ color: paperColor });
          break;
        }
        case "painterly": {
          const warm = color.clone().lerp(new THREE.Color("#f5cfa0"), 0.12);
          next = new THREE.MeshLambertMaterial({ color: warm, map });
          break;
        }
        case "semiflat": {
          next = new THREE.MeshStandardMaterial({
            color,
            map,
            roughness: 0.78,
            metalness: 0.05
          });
          break;
        }
        case "pbr":
        default: {
          const cloned = srcMat.clone();
          if (costumeTintHex && "color" in cloned && cloned.color instanceof THREE.Color) {
            cloned.color.copy(color);
          }
          next = cloned;
          break;
        }
      }
      // Remember base roughness/metalness so per-frame CSS overrides can reset cleanly
      if (next instanceof THREE.MeshStandardMaterial) {
        next.userData.__h6BaseRoughness = next.roughness;
        next.userData.__h6BaseMetalness = next.metalness;
      }
      created.push(next);
      return next;
    };

    if (Array.isArray(orig)) {
      node.material = orig.map(convertSingle);
    } else {
      node.material = convertSingle(orig);
    }
    node.userData.__h6AppliedMaterials = created;

    node.castShadow = true;
    node.receiveShadow = true;

    if (theme.outline?.enabled && !(node instanceof THREE.SkinnedMesh)) {
      const outlineMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(theme.outline.color),
        side: THREE.BackSide
      });
      const outlineMesh = new THREE.Mesh(node.geometry, outlineMat);
      outlineMesh.userData.__h6Outline = true;
      const s = 1 + theme.outline.thickness;
      outlineMesh.scale.set(s, s, s);
      node.add(outlineMesh);
    }
  });
}

/**
 * Applies per-frame opacity, roughness, and metalness overrides AND always resets
 * them when back at defaults so backward seeking never leaves stale material state.
 */
export function applyPerFrameMaterialState(
  root: THREE.Object3D,
  opacity: number,
  roughness?: number,
  metalness?: number
): void {
  const isTransparent = opacity < 0.999;
  root.traverse((n) => {
    if (!(n instanceof THREE.Mesh) || n.userData.__h6Outline === true) return;
    const mats = Array.isArray(n.material) ? n.material : [n.material];
    for (const m of mats) {
      if (m.opacity !== opacity || m.transparent !== isTransparent) {
        m.opacity = opacity;
        m.transparent = isTransparent;
        m.needsUpdate = true;
      }
      if (m instanceof THREE.MeshStandardMaterial) {
        const baseR = (m.userData.__h6BaseRoughness as number | undefined) ?? 0.75;
        const baseM = (m.userData.__h6BaseMetalness as number | undefined) ?? 0.05;
        m.roughness = roughness !== undefined ? roughness : baseR;
        m.metalness = metalness !== undefined ? metalness : baseM;
      }
    }
  });
}
