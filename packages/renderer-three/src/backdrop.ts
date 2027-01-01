import * as THREE from "three";
import type { BackdropIR, BackdropPreset } from "@omega/html6-ir";

export const BACKDROP_PRESETS: readonly BackdropPreset[] = [
  "portal",
  "constellation",
  "warp-field",
  "aurora",
  "liquid",
  "crt",
  "sunset-waves"
] as const;

const PRESET_INDEX: Record<BackdropPreset, number> = {
  portal: 0,
  constellation: 1,
  "warp-field": 2,
  aurora: 3,
  liquid: 4,
  crt: 5,
  "sunset-waves": 6
};

const BACKDROP_VERTEX_SHADER = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.9999, 1.0);
}
`;

const BACKDROP_FRAGMENT_SHADER = `
precision highp float;

uniform int uPreset;
uniform float uTime;
uniform float uSeed;
uniform vec3 uColor;
uniform vec3 uAccent;
uniform float uIntensity;
uniform float uScale;
uniform float uOpacity;
uniform vec2 uResolution;

varying vec2 vUv;

float hash21(vec2 p) {
  p = fract(p * vec2(234.34, 435.345) + uSeed * 0.013);
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}

vec2 hash22(vec2 p) {
  float n = hash21(p);
  return vec2(n, hash21(p + n + 19.19));
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i + vec2(0.0, 0.0)), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    v += a * valueNoise(p);
    p = rot * p * 2.02;
    a *= 0.5;
  }
  return v;
}

float distToSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / max(0.0001, dot(ba, ba)), 0.0, 1.0);
  return length(pa - ba * h);
}

vec3 renderPortal(vec2 uv, float aspect, float t, float sc) {
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * (2.2 / max(0.25, sc));
  float r = length(p);
  float a = atan(p.y, p.x);

  float swirl = a + 3.2 / (r + 0.32) - t * 1.15;
  float plasma = fbm(vec2(cos(swirl) * 2.2 + r * 3.5, sin(swirl) * 2.2 - t * 0.7));
  float ring = exp(-abs(r - 0.44 - (plasma - 0.5) * 0.14) * 14.0);
  float outerArcs = exp(-abs(r - 0.78 - sin(a * 4.0 + t * 1.6) * 0.05) * 10.0) * 0.55;
  float core = exp(-r * 3.6) * 0.95;
  float filaments = pow(max(0.0, sin(a * 7.0 + r * 12.0 - t * 2.6 + plasma * 4.0)), 4.0) * exp(-r * 1.5);

  vec3 secondary = vec3(uAccent.b * 0.8 + 0.2, uAccent.r * 0.55 + 0.3, uAccent.g * 0.9 + 0.1);
  vec3 col = uColor * (0.55 + 0.45 * (1.0 - smoothstep(0.0, 1.35, r)));
  col += mix(uAccent, secondary, plasma) * (ring * 1.35 + outerArcs + filaments * 0.75);
  col += mix(uAccent, vec3(1.0), 0.72) * core * 0.85;
  return col;
}

vec3 renderConstellation(vec2 uv, float aspect, float t, float sc) {
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * (5.2 * sc);
  vec2 gv = fract(p) - 0.5;
  vec2 id = floor(p);

  float neb = fbm(uv * vec2(aspect, 1.0) * 2.6 + vec2(t * 0.05, -t * 0.03));
  vec3 col = uColor * (0.65 + neb * 0.65) + uAccent * pow(neb, 3.0) * 0.35;

  vec2 pts[9];
  int idx = 0;
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 offs = vec2(float(x), float(y));
      vec2 rnd = hash22(id + offs);
      vec2 pos = offs + 0.34 * sin(t * 0.55 + rnd * 6.28318);
      pts[idx] = pos;
      idx++;
    }
  }

  float stars = 0.0;
  float lines = 0.0;
  vec2 centerPt = pts[4];
  for (int i = 0; i < 9; i++) {
    float d = length(gv - pts[i]);
    float twinkle = 0.72 + 0.28 * sin(t * 2.8 + float(i) * 2.1 + uSeed);
    stars += (0.012 / (d * d + 0.0022)) * twinkle * 0.22;
    if (i != 4) {
      float segLen = length(centerPt - pts[i]);
      if (segLen < 1.38) {
        float ld = distToSegment(gv, centerPt, pts[i]);
        float fade = smoothstep(1.38, 0.55, segLen);
        lines += smoothstep(0.022, 0.004, ld) * fade * 0.55;
      }
    }
  }
  // Fine background circular pinpoint star dust
  vec2 fineUv = uv * vec2(aspect, 1.0) * 68.0;
  vec2 fineCell = floor(fineUv);
  vec2 fineFrac = fract(fineUv) - 0.5;
  float dustRnd = hash21(fineCell);
  float dustDot = smoothstep(0.24, 0.04, length(fineFrac));
  float dust = step(0.955, dustRnd) * dustDot * (0.45 + 0.55 * sin(t * 3.0 + dustRnd * 40.0));

  col += mix(uAccent, vec3(1.0), 0.55) * stars;
  col += uAccent * lines * 0.85;
  col += vec3(0.88, 0.94, 1.0) * dust * 0.8;
  return col;
}

vec3 renderWarpField(vec2 uv, float aspect, float t, float sc) {
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0);
  float r = max(0.001, length(p));
  float a = atan(p.y, p.x);

  float sectorCount = floor(42.0 * sc);
  float sectorId = floor((a + 3.14159265) / 6.2831853 * sectorCount);
  float sectorFrac = fract((a + 3.14159265) / 6.2831853 * sectorCount) - 0.5;
  float rnd = hash21(vec2(sectorId, 17.3));

  float radialFlow = fract(log(r + 0.06) * 2.4 - t * (0.75 + rnd * 0.65) + rnd);
  float streak = smoothstep(0.32, 0.0, abs(sectorFrac)) * smoothstep(0.0, 0.25, radialFlow) * smoothstep(1.0, 0.65, radialFlow);
  streak *= smoothstep(0.04, 0.35, r);

  float rings = pow(0.5 + 0.5 * sin(log(r + 0.05) * 14.0 - t * 4.5), 6.0) * exp(-r * 1.4);
  float coreGlow = exp(-r * 6.5);

  vec3 col = uColor * (0.4 + 0.6 * smoothstep(0.0, 1.0, r));
  col += mix(uAccent, vec3(0.95, 0.98, 1.0), 0.45) * streak * (0.85 + rnd * 0.8);
  col += uAccent * rings * 0.65;
  col += mix(uAccent, vec3(1.0), 0.75) * coreGlow * 0.85;
  return col;
}

vec3 renderAurora(vec2 uv, float aspect, float t, float sc) {
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);
  vec3 sky = mix(uColor * 0.45, uColor * 1.15, 1.0 - uv.y);

  // Crisp circular night stars
  vec2 starUv = uv * vec2(aspect, 1.0) * 62.0;
  vec2 starGrid = floor(starUv);
  vec2 starFrac = fract(starUv) - 0.5;
  float sRnd = hash21(starGrid);
  float starDot = smoothstep(0.24, 0.03, length(starFrac));
  float star = step(0.96, sRnd) * starDot * (0.45 + 0.55 * sin(t * 2.2 + sRnd * 50.0)) * smoothstep(0.25, 0.85, uv.y);
  sky += vec3(0.88, 0.94, 1.0) * star * 0.75;

  vec3 ribbonCol = vec3(0.0);
  vec3 secCol = vec3(uAccent.g * 0.5 + 0.35, uAccent.b * 0.85 + 0.15, uAccent.r * 0.75 + 0.25);
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float wave = sin(p.x * (2.2 + fi * 0.8) * sc + t * (0.42 + fi * 0.18) + fi * 1.9) * 0.14
               + cos(p.x * (4.1 - fi * 0.6) * sc - t * 0.28 + fi) * 0.06;
    float centerY = 0.44 + fi * 0.13 + wave;
    float dist = uv.y - centerY;
    float curtain = exp(-abs(dist) * (10.0 - fi * 1.5)) * smoothstep(-0.18, 0.05, dist);
    float shimmer = 0.65 + 0.35 * sin(p.x * 16.0 * sc + fbm(vec2(p.x * 3.0, t * 0.35 + fi)) * 6.0);
    ribbonCol += mix(uAccent, secCol, fi * 0.42) * curtain * shimmer * (0.72 - fi * 0.12);
  }

  return sky + ribbonCol;
}

vec3 renderLiquid(vec2 uv, float aspect, float t, float sc) {
  vec2 p = (uv - 0.5) * vec2(aspect, 1.0) * (2.6 * sc);
  vec2 q = vec2(
    fbm(p + vec2(0.0, 0.0) + t * 0.18),
    fbm(p + vec2(5.2, 1.3) - t * 0.15)
  );
  vec2 r = vec2(
    fbm(p + 3.2 * q + vec2(1.7, 9.2) + t * 0.22),
    fbm(p + 3.2 * q + vec2(8.3, 2.8) - t * 0.19)
  );
  float f = fbm(p + 2.8 * r);

  // Specular metallic sheen from derivative approximation
  float ridge = smoothstep(0.45, 0.88, f);
  float irid = 0.5 + 0.5 * cos(6.28318 * (f * 1.35 + q.x * 0.45 + t * 0.08));
  vec3 sheenCol = mix(uAccent, vec3(1.0, 0.94, 0.88), 0.35 + 0.35 * irid);

  vec3 col = mix(uColor * 0.45, uColor * 1.25, f);
  col = mix(col, uAccent, smoothstep(0.32, 0.72, length(q)));
  col += sheenCol * pow(ridge, 2.6) * 0.85;
  return col;
}

vec3 renderCrt(vec2 uv, float aspect, float t, float sc) {
  // Subtle CRT barrel curvature
  vec2 centered = uv * 2.0 - 1.0;
  vec2 barrel = centered * (1.0 + 0.12 * dot(centered, centered));
  vec2 cuv = barrel * 0.5 + 0.5;
  float inBounds = step(0.0, cuv.x) * step(cuv.x, 1.0) * step(0.0, cuv.y) * step(cuv.y, 1.0);

  vec2 gridUv = cuv * vec2(aspect, 1.0) * (12.0 * sc);
  vec2 gridF = abs(fract(gridUv - 0.5) - 0.5) / 0.5;
  float gridLine = smoothstep(0.92, 0.99, max(gridF.x, gridF.y));

  // Animated oscilloscope wave across center
  float waveY = 0.5
    + sin(cuv.x * 14.0 * sc - t * 3.4) * 0.11
    + sin(cuv.x * 29.0 * sc + t * 5.1) * 0.045;
  float scope = exp(-abs(cuv.y - waveY) * 42.0);
  float sweep = exp(-abs(fract(cuv.x - t * 0.25) - 0.5) * 10.0) * 0.35;

  float scanline = 0.78 + 0.22 * sin(cuv.y * uResolution.y * 1.5);
  float phosphor = 0.92 + 0.08 * sin(cuv.x * uResolution.x * 0.9);
  float vig = 1.0 - smoothstep(0.45, 1.25, length(centered));

  vec3 col = uColor * 0.55;
  col += uAccent * (gridLine * 0.32 + scope * 1.15 + sweep * 0.4);
  col += vec3(0.9, 1.0, 0.95) * pow(scope, 3.0) * 0.65;
  return col * scanline * phosphor * (0.45 + 0.55 * vig) * inBounds;
}

vec3 renderSunsetWaves(vec2 uv, float aspect, float t, float sc) {
  float horizon = 0.44;
  vec3 col;

  if (uv.y >= horizon) {
    // Sky gradient + striped synthwave sun
    float skyT = (uv.y - horizon) / max(0.01, 1.0 - horizon);
    col = mix(uAccent * 0.78, uColor * 0.55, pow(skyT, 0.72));

    vec2 sunP = vec2((uv.x - 0.5) * aspect, uv.y - (horizon + 0.2));
    float dSun = length(sunP);
    float sunRadius = 0.22 / max(0.5, sqrt(sc));
    float sunDisc = 1.0 - smoothstep(sunRadius - 0.008, sunRadius + 0.008, dSun);
    float stripe = step(0.18 + max(0.0, (0.04 - sunP.y) * 1.8), fract((sunP.y + 0.25) * 26.0));
    float sunMask = sunDisc * mix(1.0, stripe, smoothstep(0.06, -0.12, sunP.y));
    vec3 sunCol = mix(uAccent, vec3(1.0, 0.93, 0.58), clamp((sunP.y + sunRadius) / (2.0 * sunRadius), 0.0, 1.0));
    float sunHalo = exp(-dSun * 4.5) * 0.55;

    col += sunCol * sunHalo;
    col = mix(col, sunCol * 1.25, sunMask);
  } else {
    // Animated perspective synthwave grid over rolling waves
    float depth = max(0.025, horizon - uv.y);
    float perspZ = (0.38 / depth) * sc + t * 2.4;
    float perspX = ((uv.x - 0.5) * aspect / depth) * 0.55 * sc;
    float wave = sin(perspX * 0.8 + t * 1.4) * cos(perspZ * 0.55) * 0.16;

    vec2 g = abs(fract(vec2(perspX, perspZ + wave) - 0.5) - 0.5);
    float line = 1.0 - smoothstep(0.02, 0.075, min(g.x, g.y));
    float distFade = smoothstep(0.02, 0.34, depth);

    col = mix(uAccent * 0.45, uColor * 0.38, distFade);
    col += mix(uAccent, vec3(0.45, 0.92, 1.0), 0.45) * line * (1.0 - distFade * 0.45) * 0.95;
  }

  // Horizon bloom line
  float hGlow = exp(-abs(uv.y - horizon) * 34.0);
  col += mix(uAccent, vec3(1.0, 0.88, 0.72), 0.5) * hGlow * 0.85;
  return col;
}

void main() {
  float aspect = uResolution.x / max(1.0, uResolution.y);
  vec3 col;

  if (uPreset == 0) {
    col = renderPortal(vUv, aspect, uTime, uScale);
  } else if (uPreset == 1) {
    col = renderConstellation(vUv, aspect, uTime, uScale);
  } else if (uPreset == 2) {
    col = renderWarpField(vUv, aspect, uTime, uScale);
  } else if (uPreset == 3) {
    col = renderAurora(vUv, aspect, uTime, uScale);
  } else if (uPreset == 4) {
    col = renderLiquid(vUv, aspect, uTime, uScale);
  } else if (uPreset == 5) {
    col = renderCrt(vUv, aspect, uTime, uScale);
  } else {
    col = renderSunsetWaves(vUv, aspect, uTime, uScale);
  }

  col *= clamp(uIntensity, 0.0, 2.5);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), clamp(uOpacity, 0.0, 1.0));
}
`;

export function getBackdropPresetIndex(preset: BackdropPreset): number {
  return PRESET_INDEX[preset] ?? 0;
}

/**
 * Creates a deterministic fullscreen WebGL2 procedural GLSL backdrop mesh that sits
 * behind 3D stage geometry (renderOrder = -1000, depthWrite = false, depthTest = false)
 * so post-processing (bloom, god-rays, grading) and GPU shader transitions compose seamlessly.
 */
export function createProceduralBackdropMesh(width: number, height: number): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(2, 2);
  const mat = new THREE.ShaderMaterial({
    vertexShader: BACKDROP_VERTEX_SHADER,
    fragmentShader: BACKDROP_FRAGMENT_SHADER,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    uniforms: {
      uPreset: { value: 0 },
      uTime: { value: 0 },
      uSeed: { value: 42 },
      uColor: { value: new THREE.Color("#0b1026") },
      uAccent: { value: new THREE.Color("#6366f1") },
      uIntensity: { value: 1 },
      uScale: { value: 1 },
      uOpacity: { value: 1 },
      uResolution: { value: new THREE.Vector2(Math.max(1, width), Math.max(1, height)) }
    }
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "__h6_procedural_backdrop";
  mesh.frustumCulled = false;
  mesh.renderOrder = -1000;
  mesh.visible = false;
  return mesh;
}

export function updateProceduralBackdropMesh(
  mesh: THREE.Mesh,
  backdrop: BackdropIR,
  timeSeconds: number,
  seed: number,
  width: number,
  height: number
): void {
  if (!(mesh.material instanceof THREE.ShaderMaterial)) return;
  const u = mesh.material.uniforms;
  u.uPreset!.value = getBackdropPresetIndex(backdrop.preset);
  u.uTime!.value = timeSeconds * backdrop.speed;
  u.uSeed!.value = seed % 10000;
  (u.uColor!.value as THREE.Color).set(backdrop.color || "#0b1026");
  (u.uAccent!.value as THREE.Color).set(backdrop.accent || "#6366f1");
  u.uIntensity!.value = backdrop.intensity;
  u.uScale!.value = backdrop.scale;
  u.uOpacity!.value = backdrop.opacity;
  (u.uResolution!.value as THREE.Vector2).set(Math.max(1, width), Math.max(1, height));
}
