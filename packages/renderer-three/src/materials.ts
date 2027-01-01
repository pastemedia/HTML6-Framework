import * as THREE from "three";
import type { MaterialPreset } from "@omega/html6-ir";
import type { ThemePack } from "@omega/html6-themes";

export const STUDIO_MATERIAL_PRESETS: readonly MaterialPreset[] = [
  "glass",
  "holographic",
  "chrome",
  "halftone",
  "wireframe-glow"
] as const;

let cachedToonGradient: THREE.DataTexture | undefined;
let cachedStudioEnvMap: THREE.DataTexture | undefined;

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

/**
 * Generates a compact, zero-asset procedural equirectangular studio HDRI-style
 * environment texture (overhead softbox + warm/cool rim panels) so physical
 * `.mat-glass` and `.mat-chrome` materials exhibit realistic specular reflections offline.
 */
export function getStudioEnvMap(): THREE.DataTexture {
  if (cachedStudioEnvMap) return cachedStudioEnvMap;
  const w = 64;
  const h = 32;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1); // 0 = bottom, 1 = top
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1);
      // Base studio cyclorama gradient
      let r = 24 + v * 58;
      let g = 30 + v * 64;
      let b = 46 + v * 78;

      // Overhead studio softbox strip
      const topBox = Math.exp(-Math.pow((v - 0.86) * 7.5, 2)) * Math.exp(-Math.pow((u - 0.5) * 3.2, 2));
      r += topBox * 235;
      g += topBox * 240;
      b += topBox * 255;

      // Warm key panel on left
      const keyPanel = Math.exp(-Math.pow((u - 0.22) * 8.0, 2)) * Math.exp(-Math.pow((v - 0.56) * 5.0, 2));
      r += keyPanel * 210;
      g += keyPanel * 165;
      b += keyPanel * 120;

      // Cool cyan/violet rim panel on right
      const rimPanel = Math.exp(-Math.pow((u - 0.78) * 8.0, 2)) * Math.exp(-Math.pow((v - 0.52) * 5.0, 2));
      r += rimPanel * 90;
      g += rimPanel * 175;
      b += rimPanel * 235;

      // Horizon accent line
      const horizon = Math.exp(-Math.pow((v - 0.48) * 20.0, 2));
      r += horizon * 45;
      g += horizon * 55;
      b += horizon * 75;

      const idx = (y * w + x) * 4;
      data[idx] = Math.min(255, Math.round(r));
      data[idx + 1] = Math.min(255, Math.round(g));
      data[idx + 2] = Math.min(255, Math.round(b));
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  cachedStudioEnvMap = tex;
  return tex;
}

const STUDIO_SHADER_VERTEX = `
varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vViewDir;

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorldPos = wp.xyz;
  vNormalWorld = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - wp.xyz);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const HOLOGRAPHIC_FRAGMENT = `
precision highp float;
uniform vec3 uBaseColor;
uniform float uTime;
uniform float uOpacity;
varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vViewDir;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

void main() {
  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(vec3(0.6, 0.9, 0.55));
  vec3 H = normalize(L + V);

  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 2.4);
  float diff = 0.35 + 0.65 * max(dot(N, L), 0.0);
  float spec = pow(max(dot(N, H), 0.0), 42.0);

  // Iridescent rainbow spectrum driven by viewing angle + surface height + time
  float phase = fresnel * 1.45 + vWorldPos.y * 0.55 + vWorldPos.x * 0.25 + uTime * 0.4;
  vec3 irid = 0.55 + 0.45 * cos(6.28318 * (phase + vec3(0.0, 0.33, 0.67)));

  // Deterministic circular micro-glitter sparkles
  vec3 gCoord = vWorldPos * 34.0;
  vec3 cell = floor(gCoord);
  vec3 cellFrac = fract(gCoord) - 0.5;
  float sparkDot = smoothstep(0.32, 0.04, length(cellFrac));
  float spark = step(0.91, hash31(cell + floor(uTime * 4.0) * 0.015)) * sparkDot;
  float glint = spark * (0.5 + 0.5 * fresnel) * (0.65 + 0.35 * sin(uTime * 7.5 + cell.x * 3.1 + cell.y * 2.3));

  vec3 col = mix(uBaseColor * 0.45, irid, 0.72) * diff;
  col += irid * fresnel * 0.95;
  col += vec3(1.0, 0.98, 1.0) * (spec * 0.85 + glint * 1.15);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), clamp(uOpacity, 0.0, 1.0));
}
`;

const HALFTONE_FRAGMENT = `
precision highp float;
uniform vec3 uBaseColor;
uniform float uTime;
uniform float uOpacity;
varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vViewDir;

void main() {
  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(vec3(0.65, 0.85, 0.5));

  float lum = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
  float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 3.0);

  // Crisp screen-space rotated halftone print dot grid
  float angle = 0.523598; // 30 deg print screen angle
  mat2 rot = mat2(cos(angle), -sin(angle), sin(angle), cos(angle));
  vec2 cellUv = fract((rot * gl_FragCoord.xy) / 7.5) - 0.5;
  float dist = length(cellUv);

  float dotRadius = mix(0.46, 0.06, lum);
  float inkMask = 1.0 - smoothstep(dotRadius - 0.06, dotRadius + 0.06, dist);

  vec3 highlightCol = mix(uBaseColor, vec3(1.0, 0.97, 0.92), 0.55);
  vec3 shadowCol = uBaseColor * 0.22;
  vec3 col = mix(highlightCol, shadowCol, inkMask);
  // Crisp comic edge ink
  col = mix(col, vec3(0.06, 0.07, 0.11), smoothstep(0.55, 0.82, fresnel));
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), clamp(uOpacity, 0.0, 1.0));
}
`;

const WIREFRAME_GLOW_FRAGMENT = `
precision highp float;
uniform vec3 uBaseColor;
uniform float uTime;
uniform float uOpacity;
varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vViewDir;

void main() {
  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(vViewDir);
  float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 2.1);

  // Animated world-space triplanar cyber grid
  vec3 g = abs(fract(vWorldPos * 4.5 - 0.5) - 0.5);
  float lineX = 1.0 - smoothstep(0.03, 0.075, min(g.y, g.z));
  float lineY = 1.0 - smoothstep(0.03, 0.075, min(g.x, g.z));
  float lineZ = 1.0 - smoothstep(0.03, 0.075, min(g.x, g.y));
  vec3 w = abs(N);
  float grid = clamp(lineX * w.x + lineY * w.y + lineZ * w.z, 0.0, 1.0);

  float scan = 0.72 + 0.28 * sin(vWorldPos.y * 8.0 - uTime * 3.2);
  vec3 glowCol = mix(vec3(0.22, 0.85, 1.0), uBaseColor * 1.4 + vec3(0.2), 0.45);
  vec3 coreCol = vec3(0.04, 0.07, 0.14);

  vec3 col = coreCol + glowCol * (fresnel * 1.25 + grid * 0.95) * scan;
  float alpha = clamp((0.35 + fresnel * 0.65 + grid * 0.55) * uOpacity, 0.0, 1.0);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), alpha);
}
`;

const STUDIO_GLASS_FRAGMENT = `
precision highp float;
uniform vec3 uBaseColor;
uniform float uTime;
uniform float uOpacity;
varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vViewDir;

vec3 sampleStudioEnv(vec3 dir) {
  vec3 d = normalize(dir);
  float y = d.y * 0.5 + 0.5;
  vec3 col = mix(vec3(0.08, 0.11, 0.22), vec3(0.24, 0.34, 0.56), y);
  // Overhead studio softbox strip
  float topBox = smoothstep(0.68, 0.94, d.y) * smoothstep(0.75, 0.15, abs(d.x));
  col += vec3(1.15, 1.18, 1.25) * topBox;
  // Warm key softbox left
  float keyBox = pow(max(0.0, dot(d, normalize(vec3(-0.75, 0.35, 0.55)))), 14.0);
  col += vec3(1.0, 0.84, 0.68) * keyBox * 1.1;
  // Cool cyan-violet rim softbox right
  float rimBox = pow(max(0.0, dot(d, normalize(vec3(0.78, 0.25, -0.45)))), 12.0);
  col += vec3(0.45, 0.82, 1.15) * rimBox * 1.25;
  return col;
}

void main() {
  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(vec3(0.55, 0.88, 0.62));
  vec3 H = normalize(L + V);
  vec3 R = reflect(-V, N);

  float ndotv = clamp(abs(dot(N, V)), 0.0, 1.0);
  float fresnel = pow(1.0 - ndotv, 2.2);
  float spec = pow(max(dot(N, H), 0.0), 72.0);
  float caust = pow(max(0.0, dot(N, normalize(vec3(-0.5, -0.4, 0.75)))), 4.0);

  vec3 envRefl = sampleStudioEnv(R);
  // Subtle chromatic dispersion along grazing Fresnel edges
  vec3 dispTint = vec3(
    0.72 + 0.28 * sin(fresnel * 4.5 + uTime * 0.4),
    0.88 + 0.12 * sin(fresnel * 4.5 + 1.8 + uTime * 0.4),
    1.0
  );
  vec3 glassTint = mix(uBaseColor, vec3(0.68, 0.9, 1.0), 0.72);
  vec3 col = glassTint * (0.22 + caust * 0.48) + envRefl * (0.38 + fresnel * 0.95) * dispTint;
  col += vec3(1.0, 0.99, 1.0) * (spec * 1.2 + fresnel * 0.42);
  float alpha = clamp((0.34 + fresnel * 0.62 + spec * 0.45) * uOpacity, 0.0, 1.0);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), alpha);
}
`;

const STUDIO_CHROME_FRAGMENT = `
precision highp float;
uniform vec3 uBaseColor;
uniform float uTime;
uniform float uOpacity;
varying vec3 vNormalWorld;
varying vec3 vWorldPos;
varying vec3 vViewDir;

vec3 sampleChromeEnv(vec3 dir) {
  vec3 d = normalize(dir);
  float horiz = exp(-abs(d.y) * 9.0);
  vec3 sky = mix(vec3(0.16, 0.21, 0.34), vec3(0.55, 0.68, 0.88), clamp(d.y, 0.0, 1.0));
  vec3 ground = mix(vec3(0.12, 0.13, 0.18), vec3(0.04, 0.05, 0.09), clamp(-d.y, 0.0, 1.0));
  vec3 col = d.y >= 0.0 ? sky : ground;
  col += vec3(0.85, 0.9, 1.0) * horiz * 0.75;

  // High-contrast studio light strips for unmistakable liquid-chrome bands
  float strip1 = smoothstep(0.62, 0.9, d.y) * smoothstep(0.65, 0.1, abs(d.x - 0.15));
  float strip2 = pow(max(0.0, dot(d, normalize(vec3(-0.8, 0.35, 0.5)))), 18.0);
  float strip3 = pow(max(0.0, dot(d, normalize(vec3(0.75, 0.2, 0.55)))), 16.0);
  col += vec3(1.25, 1.28, 1.35) * strip1;
  col += vec3(1.05, 0.9, 0.75) * strip2 * 1.3;
  col += vec3(0.65, 0.92, 1.25) * strip3 * 1.2;
  return col;
}

void main() {
  vec3 N = normalize(vNormalWorld);
  vec3 V = normalize(vViewDir);
  vec3 L = normalize(vec3(0.55, 0.9, 0.6));
  vec3 H = normalize(L + V);
  vec3 R = reflect(-V, N);

  float fresnel = pow(1.0 - clamp(abs(dot(N, V)), 0.0, 1.0), 3.0);
  float spec = pow(max(dot(N, H), 0.0), 96.0);

  vec3 metalTint = mix(vec3(0.92, 0.95, 1.0), uBaseColor, 0.18);
  vec3 col = sampleChromeEnv(R) * metalTint;
  col += vec3(1.0) * (spec * 1.15 + fresnel * 0.35);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), clamp(uOpacity, 0.0, 1.0));
}
`;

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

function createStudioPresetMaterial(preset: MaterialPreset, baseColor: THREE.Color): THREE.Material {
  switch (preset) {
    case "glass": {
      const mat = new THREE.ShaderMaterial({
        vertexShader: STUDIO_SHADER_VERTEX,
        fragmentShader: STUDIO_GLASS_FRAGMENT,
        transparent: true,
        side: THREE.DoubleSide,
        uniforms: {
          uBaseColor: { value: baseColor.clone() },
          uTime: { value: 0 },
          uOpacity: { value: 1 }
        }
      });
      mat.userData.__h6StudioPreset = "glass";
      return mat;
    }
    case "chrome": {
      const mat = new THREE.ShaderMaterial({
        vertexShader: STUDIO_SHADER_VERTEX,
        fragmentShader: STUDIO_CHROME_FRAGMENT,
        transparent: true,
        uniforms: {
          uBaseColor: { value: baseColor.clone() },
          uTime: { value: 0 },
          uOpacity: { value: 1 }
        }
      });
      mat.userData.__h6StudioPreset = "chrome";
      return mat;
    }
    case "holographic": {
      const mat = new THREE.ShaderMaterial({
        vertexShader: STUDIO_SHADER_VERTEX,
        fragmentShader: HOLOGRAPHIC_FRAGMENT,
        transparent: true,
        uniforms: {
          uBaseColor: { value: baseColor.clone() },
          uTime: { value: 0 },
          uOpacity: { value: 1 }
        }
      });
      mat.userData.__h6StudioPreset = "holographic";
      return mat;
    }
    case "halftone": {
      const mat = new THREE.ShaderMaterial({
        vertexShader: STUDIO_SHADER_VERTEX,
        fragmentShader: HALFTONE_FRAGMENT,
        transparent: true,
        uniforms: {
          uBaseColor: { value: baseColor.clone() },
          uTime: { value: 0 },
          uOpacity: { value: 1 }
        }
      });
      mat.userData.__h6StudioPreset = "halftone";
      return mat;
    }
    case "wireframe-glow": {
      const mat = new THREE.ShaderMaterial({
        vertexShader: STUDIO_SHADER_VERTEX,
        fragmentShader: WIREFRAME_GLOW_FRAGMENT,
        transparent: true,
        side: THREE.DoubleSide,
        uniforms: {
          uBaseColor: { value: baseColor.clone() },
          uTime: { value: 0 },
          uOpacity: { value: 1 }
        }
      });
      mat.userData.__h6StudioPreset = "wireframe-glow";
      return mat;
    }
  }
}

/**
 * Applies a ThemePack's material profile (or an explicit `.mat-*` procedural studio preset)
 * cleanly to a Three.js object subtree. Disposes previously generated materials & outlines
 * before replacing them so repeated live theme switching causes zero GPU memory leaks.
 */
export function applyThemeToObject(
  root: THREE.Object3D,
  theme: ThemePack,
  costume?: string,
  materialPreset?: MaterialPreset
): void {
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
      if (materialPreset) {
        next = createStudioPresetMaterial(materialPreset, color);
      } else {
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

    node.castShadow = materialPreset !== "wireframe-glow";
    node.receiveShadow = true;

    if (!materialPreset && theme.outline?.enabled && !(node instanceof THREE.SkinnedMesh)) {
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
 * Applies per-frame opacity, roughness, metalness, and shader time overrides AND always resets
 * them when back at defaults so backward seeking never leaves stale material state.
 */
export function applyPerFrameMaterialState(
  root: THREE.Object3D,
  opacity: number,
  roughness?: number,
  metalness?: number,
  timeSeconds = 0
): void {
  root.traverse((n) => {
    if (!(n instanceof THREE.Mesh) || n.userData.__h6Outline === true) return;
    const mats = Array.isArray(n.material) ? n.material : [n.material];
    for (const m of mats) {
      if (m instanceof THREE.ShaderMaterial && m.userData.__h6StudioPreset) {
        if (m.uniforms.uTime) m.uniforms.uTime.value = timeSeconds;
        if (m.uniforms.uOpacity) m.uniforms.uOpacity.value = opacity;
        continue;
      }
      const baseOpacity = typeof m.userData.__h6BaseOpacity === "number" ? m.userData.__h6BaseOpacity : 1;
      const preserveAlpha = m.userData.__h6PreserveAlpha === true;
      const effectiveOpacity = baseOpacity * opacity;
      const isTransparent = preserveAlpha || effectiveOpacity < 0.999 || m.userData.__h6StudioPreset === "glass";
      if (m.opacity !== effectiveOpacity || m.transparent !== isTransparent) {
        m.opacity = effectiveOpacity;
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
