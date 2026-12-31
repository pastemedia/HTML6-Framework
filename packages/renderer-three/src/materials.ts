import * as THREE from "three";
import type { ThemePack } from "@omega/html6-themes";

let cachedToonGradient: THREE.DataTexture | undefined;

function getToonGradientTexture(): THREE.DataTexture {
  if (cachedToonGradient) return cachedToonGradient;
  // 3-step cel shading ramp
  const data = new Uint8Array([80, 80, 80, 255, 170, 170, 170, 255, 255, 255, 255, 255]);
  const tex = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  tex.minFilter = THREE.NearestFilter;
  tex.magFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  cachedToonGradient = tex;
  return tex;
}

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

/**
 * Applies a ThemePack's material profile cleanly to a Three.js object subtree
 * while preserving original material backup in userData for live theme switching.
 */
export function applyThemeToObject(root: THREE.Object3D, theme: ThemePack): void {
  root.traverse((node) => {
    if (!(node instanceof THREE.Mesh)) return;
    if (node.userData.__h6Outline === true) return;

    // Preserve original material on first visit so theme switching is lossless
    if (!node.userData.__h6OrigMaterial) {
      node.userData.__h6OrigMaterial = node.material;
    }

    // Remove previous outline child if present
    const prevOutline = node.children.find((c) => c.userData.__h6Outline === true);
    if (prevOutline) {
      node.remove(prevOutline);
      if (prevOutline instanceof THREE.Mesh) {
        (prevOutline.material as THREE.Material).dispose();
      }
    }

    const orig = node.userData.__h6OrigMaterial as THREE.Material | THREE.Material[];
    const convertSingle = (srcMat: THREE.Material): THREE.Material => {
      const color = extractBaseColor(srcMat);
      const map = extractBaseMap(srcMat);

      switch (theme.materialProfile) {
        case "toon": {
          const mat = new THREE.MeshToonMaterial({
            color,
            map,
            gradientMap: getToonGradientTexture()
          });
          return mat;
        }
        case "clay": {
          const clayColor = new THREE.Color("#c9b9aa").lerp(color, 0.15);
          return new THREE.MeshStandardMaterial({
            color: clayColor,
            roughness: 0.92,
            metalness: 0.0
          });
        }
        case "monoline": {
          const paperColor = new THREE.Color("#f5f2eb").lerp(color, 0.2);
          return new THREE.MeshLambertMaterial({
            color: paperColor
          });
        }
        case "painterly": {
          const warm = color.clone().lerp(new THREE.Color("#f5cfa0"), 0.12);
          return new THREE.MeshLambertMaterial({
            color: warm,
            map
          });
        }
        case "semiflat": {
          return new THREE.MeshStandardMaterial({
            color,
            map,
            roughness: 0.78,
            metalness: 0.05
          });
        }
        case "pbr":
        default: {
          return srcMat.clone();
        }
      }
    };

    if (Array.isArray(orig)) {
      node.material = orig.map(convertSingle);
    } else {
      node.material = convertSingle(orig);
    }

    node.castShadow = true;
    node.receiveShadow = true;

    // Optional inverted-hull ink outline for Anime and Monoline themes (skip SkinnedMesh huge artifacts by small scale)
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
