import * as THREE from "three";
import type { ColorGradePreset } from "@omega/html6-ir";

export interface GpuPostProcessParams {
  bloomIntensity: number;
  godRaysIntensity: number;
  godRaysColor: string;
  godRaysOrigin: readonly [number, number];
  dofAmount: number;
  vignetteIntensity: number;
  grainIntensity: number;
  colorGrade: ColorGradePreset;
  frameSeed: number;
  transparent: boolean;
}

const GRADE_MAP: Record<ColorGradePreset, number> = {
  none: 0,
  warm: 1,
  cool: 2,
  sepia: 3,
  noir: 4,
  vibrant: 5
};

const VERTEX_SHADER = `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const FRAGMENT_SHADER = `
precision highp float;
uniform sampler2D tDiffuse;
uniform vec2 uResolution;
uniform float uBloom;
uniform float uGodRays;
uniform vec3 uGodRaysColor;
uniform vec2 uGodRaysOrigin;
uniform float uDof;
uniform float uVignette;
uniform float uGrain;
uniform int uGrade;
uniform float uSeed;
uniform float uTransparent;

varying vec2 vUv;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031 + uSeed * 0.0017);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec3 extractHighlight(vec3 col) {
  float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
  float knee = smoothstep(0.62, 1.05, lum);
  return col * knee;
}

void main() {
  vec2 texel = 1.0 / max(uResolution, vec2(1.0));
  vec4 base = texture2D(tDiffuse, vUv);

  // Preserve exact transparent alpha background when transparent mode is active
  if (uTransparent > 0.5 && base.a < 0.002) {
    gl_FragColor = vec4(0.0);
    return;
  }

  vec3 col = base.rgb;

  // 1. GPU Shallow Depth-of-Field (8-tap radial bokeh weighted toward frame periphery)
  if (uDof > 0.01 && uTransparent < 0.5) {
    float edgeDist = smoothstep(0.18, 0.78, distance(vUv, vec2(0.5, 0.48)));
    float rad = uDof * edgeDist * 3.2;
    if (rad > 0.15) {
      vec3 acc = col;
      float wSum = 1.0;
      for (int i = 0; i < 8; i++) {
        float ang = float(i) * 0.78539816339;
        vec2 off = vec2(cos(ang), sin(ang)) * texel * rad;
        acc += texture2D(tDiffuse, clamp(vUv + off, 0.0, 1.0)).rgb;
        wSum += 1.0;
      }
      col = acc / wSum;
    }
  }

  // 2. GPU Dual-Ring Multi-Tap Bloom around bright highlights
  if (uBloom > 0.02) {
    vec3 glow = vec3(0.0);
    float r1 = 3.5;
    float r2 = 8.5;
    for (int i = 0; i < 8; i++) {
      float ang = float(i) * 0.78539816339;
      vec2 dir = vec2(cos(ang), sin(ang)) * texel;
      glow += extractHighlight(texture2D(tDiffuse, clamp(vUv + dir * r1, 0.0, 1.0)).rgb) * 0.65;
      glow += extractHighlight(texture2D(tDiffuse, clamp(vUv + dir * r2, 0.0, 1.0)).rgb) * 0.35;
    }
    col += (glow / 8.0) * (uBloom * 0.95);
  }

  // 3. GPU Screen-Space Volumetric God-Rays & Anamorphic Streak
  if (uGodRays > 0.02 && uTransparent < 0.5) {
    vec2 delta = (vUv - uGodRaysOrigin) * (1.0 / 12.0) * 0.72;
    vec2 sampleUv = vUv;
    float illumDecay = 1.0;
    vec3 shafts = vec3(0.0);
    for (int s = 0; s < 12; s++) {
      sampleUv -= delta;
      vec3 samp = extractHighlight(texture2D(tDiffuse, clamp(sampleUv, 0.0, 1.0)).rgb);
      shafts += samp * illumDecay * 0.14;
      illumDecay *= 0.91;
    }
    // Soft radial sun/flare core + subtle horizontal anamorphic streak
    float dCore = distance(vUv, uGodRaysOrigin);
    float coreHalo = exp(-dCore * 5.2) * 0.32;
    float streak = exp(-abs(vUv.y - uGodRaysOrigin.y) * 46.0) * exp(-abs(vUv.x - uGodRaysOrigin.x) * 2.2) * 0.24;
    col += (shafts + uGodRaysColor * (coreHalo + streak)) * uGodRays;
  }

  // 4. GPU Filmic Color Grading, Radial Vignette & Deterministic Film Grain
  if (uTransparent < 0.5) {
    if (uGrade == 1) { // warm
      col *= vec3(1.09, 1.02, 0.91);
      col += vec3(0.025, 0.01, -0.01);
    } else if (uGrade == 2) { // cool
      col *= vec3(0.91, 0.99, 1.11);
      col += vec3(-0.01, 0.005, 0.025);
    } else if (uGrade == 3) { // sepia
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(col, vec3(l * 1.16, l * 0.98, l * 0.76), 0.78);
    } else if (uGrade == 4) { // noir
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      float contrast = smoothstep(0.06, 0.94, l);
      col = vec3(contrast * 0.95, contrast * 0.96, contrast * 1.02);
    } else if (uGrade == 5) { // vibrant
      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(l), col, 1.24);
      col = pow(max(col, vec3(0.0)), vec3(0.96));
    }

    if (uVignette > 0.01) {
      float dist = distance(vUv, vec2(0.5));
      float vig = smoothstep(0.36, 0.88, dist);
      col *= (1.0 - vig * clamp(uVignette, 0.0, 0.85));
    }

    if (uGrain > 0.01) {
      float n = hash12(floor(vUv * uResolution)) - 0.5;
      col += vec3(n * clamp(uGrain, 0.0, 0.25) * 0.22);
    }
  }

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), base.a);
}
`;

/**
 * Hardware-accelerated WebGL2 post-processing pipeline (Bloom, Screen-Space God-Rays,
 * Shallow Disc-Bokeh DOF, Filmic Color Grading, Vignette, and Deterministic Film Grain)
 * preserving full RGBA alpha when transparent export mode is active.
 */
export class WebGL2PostProcessor {
  private target: THREE.WebGLRenderTarget;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quadGeo = new THREE.PlaneGeometry(2, 2);
  private readonly material: THREE.ShaderMaterial;
  private readonly quadMesh: THREE.Mesh;

  constructor(width: number, height: number) {
    this.target = new THREE.WebGLRenderTarget(Math.max(1, width), Math.max(1, height), {
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
      stencilBuffer: false
    });

    this.material = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tDiffuse: { value: this.target.texture },
        uResolution: { value: new THREE.Vector2(width, height) },
        uBloom: { value: 0 },
        uGodRays: { value: 0 },
        uGodRaysColor: { value: new THREE.Color("#ffd166") },
        uGodRaysOrigin: { value: new THREE.Vector2(0.5, 0.68) },
        uDof: { value: 0 },
        uVignette: { value: 0 },
        uGrain: { value: 0 },
        uGrade: { value: 0 },
        uSeed: { value: 42 },
        uTransparent: { value: 0 }
      }
    });

    this.quadMesh = new THREE.Mesh(this.quadGeo, this.material);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);
  }

  resize(width: number, height: number): void {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));
    this.target.setSize(w, h);
    (this.material.uniforms.uResolution!.value as THREE.Vector2).set(w, h);
  }

  renderWithPost(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    params: GpuPostProcessParams
  ): void {
    const u = this.material.uniforms;
    u.tDiffuse!.value = this.target.texture;
    u.uBloom!.value = params.bloomIntensity;
    u.uGodRays!.value = params.godRaysIntensity;
    (u.uGodRaysColor!.value as THREE.Color).set(params.godRaysColor);
    (u.uGodRaysOrigin!.value as THREE.Vector2).set(params.godRaysOrigin[0], params.godRaysOrigin[1]);
    u.uDof!.value = params.dofAmount;
    u.uVignette!.value = params.vignetteIntensity;
    u.uGrain!.value = params.grainIntensity;
    u.uGrade!.value = GRADE_MAP[params.colorGrade] ?? 0;
    u.uSeed!.value = params.frameSeed % 10000;
    u.uTransparent!.value = params.transparent ? 1 : 0;

    // Pass 1: Render 3D scene into offscreen RGBA render target
    renderer.setRenderTarget(this.target);
    renderer.clear();
    renderer.render(scene, camera);

    // Pass 2: Fullscreen GPU shader post-process to screen buffer
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(this.quadScene, this.quadCam);
  }

  dispose(): void {
    this.target.dispose();
    this.quadGeo.dispose();
    this.material.dispose();
  }
}
