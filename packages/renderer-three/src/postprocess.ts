import * as THREE from "three";
import type { ColorGradePreset, TransitionType } from "@omega/html6-ir";

export const SHADER_TRANSITION_TYPES = [
  "crossfade",
  "wipe-left",
  "wipe-right",
  "radial-wipe",
  "zoom-blur",
  "glitch",
  "displacement"
] as const;

export type ShaderTransitionType = (typeof SHADER_TRANSITION_TYPES)[number];

export function isShaderTransition(type: TransitionType): type is ShaderTransitionType {
  return (SHADER_TRANSITION_TYPES as readonly string[]).includes(type);
}

const TRANSITION_MODE_MAP: Record<ShaderTransitionType, number> = {
  crossfade: 0,
  "wipe-left": 1,
  "wipe-right": 2,
  "radial-wipe": 3,
  "zoom-blur": 4,
  glitch: 5,
  displacement: 6
};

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

const TRANSITION_FRAGMENT_SHADER = `
precision highp float;
uniform sampler2D tFrom;
uniform sampler2D tTo;
uniform float uProgress;
uniform int uMode;
uniform float uSeed;
uniform vec2 uResolution;

varying vec2 vUv;

float hash11(float p) {
  p = fract(p * 0.1031);
  p *= p + 33.33;
  p *= p + p;
  return fract(p);
}

float noise2d(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash11(dot(i, vec2(127.1, 311.7)) + uSeed * 0.01);
  float b = hash11(dot(i + vec2(1.0, 0.0), vec2(127.1, 311.7)) + uSeed * 0.01);
  float c = hash11(dot(i + vec2(0.0, 1.0), vec2(127.1, 311.7)) + uSeed * 0.01);
  float d = hash11(dot(i + vec2(1.0, 1.0), vec2(127.1, 311.7)) + uSeed * 0.01);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

void main() {
  float p = clamp(uProgress, 0.0, 1.0);
  float eased = p * p * (3.0 - 2.0 * p);

  if (uMode == 1) {
    // wipe-left: incoming scene sweeps from right (1.0) to left (0.0)
    float edge = 1.0 - eased;
    float soft = 0.06;
    float mask = smoothstep(edge - soft, edge + soft, vUv.x);
    vec4 a = texture2D(tFrom, vUv);
    vec4 b = texture2D(tTo, vUv);
    float sheen = exp(-abs(vUv.x - edge) * 34.0) * sin(p * 3.14159265) * 0.28;
    vec4 mixed = mix(a, b, mask);
    gl_FragColor = vec4(clamp(mixed.rgb + vec3(sheen), 0.0, 1.0), mixed.a);
    return;
  }

  if (uMode == 2) {
    // wipe-right: incoming scene sweeps from left (0.0) to right (1.0)
    float edge = eased;
    float soft = 0.06;
    float mask = 1.0 - smoothstep(edge - soft, edge + soft, vUv.x);
    vec4 a = texture2D(tFrom, vUv);
    vec4 b = texture2D(tTo, vUv);
    float sheen = exp(-abs(vUv.x - edge) * 34.0) * sin(p * 3.14159265) * 0.28;
    vec4 mixed = mix(a, b, mask);
    gl_FragColor = vec4(clamp(mixed.rgb + vec3(sheen), 0.0, 1.0), mixed.a);
    return;
  }

  if (uMode == 3) {
    // radial-wipe: circular iris reveal from center with aspect correction
    float aspect = uResolution.x / max(1.0, uResolution.y);
    vec2 centered = (vUv - vec2(0.5)) * vec2(aspect, 1.0);
    float maxR = length(vec2(aspect * 0.5, 0.5)) + 0.08;
    float r = eased * maxR;
    float d = length(centered);
    float mask = 1.0 - smoothstep(r - 0.06, r + 0.06, d);
    vec4 a = texture2D(tFrom, vUv);
    vec4 b = texture2D(tTo, vUv);
    float ring = exp(-abs(d - r) * 32.0) * sin(p * 3.14159265) * 0.32;
    vec4 mixed = mix(a, b, mask);
    gl_FragColor = vec4(clamp(mixed.rgb + vec3(ring, ring * 0.9, ring * 0.7), 0.0, 1.0), mixed.a);
    return;
  }

  if (uMode == 4) {
    // zoom-blur: cinematic whip-zoom radial motion blur across scene cut
    float strength = sin(p * 3.14159265);
    vec2 center = vec2(0.5);
    vec2 dir = vUv - center;
    vec4 accFrom = vec4(0.0);
    vec4 accTo = vec4(0.0);
    for (int i = 0; i < 8; i++) {
      float f = (float(i) / 7.0) * 0.24 * strength;
      vec2 uvFrom = clamp(center + dir * (1.0 - p * 0.32 - f), 0.0, 1.0);
      vec2 uvTo = clamp(center + dir * (1.0 + (1.0 - p) * 0.28 + f), 0.0, 1.0);
      accFrom += texture2D(tFrom, uvFrom);
      accTo += texture2D(tTo, uvTo);
    }
    accFrom /= 8.0;
    accTo /= 8.0;
    float blend = smoothstep(0.22, 0.78, p);
    gl_FragColor = mix(accFrom, accTo, blend);
    return;
  }

  if (uMode == 5) {
    // glitch: deterministic scan-band horizontal displacement + RGB chromatic split
    float intensity = sin(p * 3.14159265);
    float band = floor(vUv.y * 22.0);
    float rnd = hash11(band * 13.7 + floor(p * 18.0) * 7.3 + uSeed * 0.1) - 0.5;
    float shift = rnd * 0.16 * intensity;
    float chroma = 0.022 * intensity;

    vec2 uvA = vec2(fract(vUv.x + shift), vUv.y);
    vec2 uvB = vec2(fract(vUv.x - shift * 0.75), vUv.y);

    vec4 a = vec4(
      texture2D(tFrom, clamp(uvA + vec2(chroma, 0.0), 0.0, 1.0)).r,
      texture2D(tFrom, clamp(uvA, 0.0, 1.0)).g,
      texture2D(tFrom, clamp(uvA - vec2(chroma, 0.0), 0.0, 1.0)).b,
      texture2D(tFrom, clamp(uvA, 0.0, 1.0)).a
    );
    vec4 b = vec4(
      texture2D(tTo, clamp(uvB - vec2(chroma, 0.0), 0.0, 1.0)).r,
      texture2D(tTo, clamp(uvB, 0.0, 1.0)).g,
      texture2D(tTo, clamp(uvB + vec2(chroma, 0.0), 0.0, 1.0)).b,
      texture2D(tTo, clamp(uvB, 0.0, 1.0)).a
    );

    float sliceFlip = step(hash11(band * 3.1 + uSeed * 0.3), p);
    float mixMask = mix(eased, sliceFlip, intensity * 0.75);
    vec4 mixed = mix(a, b, mixMask);
    float scanline = 1.0 - (sin(vUv.y * uResolution.y * 1.5) * 0.5 + 0.5) * 0.12 * intensity;
    gl_FragColor = vec4(mixed.rgb * scanline, mixed.a);
    return;
  }

  if (uMode == 6) {
    // displacement: procedural liquid/ripple noise warp dissolve (Splide/Three.js style)
    float n1 = noise2d(vUv * 6.5 + vec2(p * 2.4, -p * 1.6));
    float n2 = noise2d(vUv * 13.0 - vec2(p * 3.1, p * 2.2));
    float disp = (n1 * 0.65 + n2 * 0.35) - 0.5;
    float wave = sin(p * 3.14159265);
    vec2 uvFrom = clamp(vUv + vec2(disp * 0.22 * p, disp * 0.14 * wave), 0.0, 1.0);
    vec2 uvTo = clamp(vUv - vec2(disp * 0.22 * (1.0 - p), disp * 0.14 * wave), 0.0, 1.0);
    vec4 a = texture2D(tFrom, uvFrom);
    vec4 b = texture2D(tTo, uvTo);
    float dissolve = smoothstep(disp * 0.35 + 0.15, disp * 0.35 + 0.85, p);
    gl_FragColor = mix(a, b, clamp(mix(eased, dissolve, 0.55), 0.0, 1.0));
    return;
  }

  // Default mode 0: smooth crossfade
  gl_FragColor = mix(texture2D(tFrom, vUv), texture2D(tTo, vUv), eased);
}
`;

/**
 * Hardware-accelerated WebGL2 post-processing & dual-scene transition shader pipeline:
 * - Post-Processing: Bloom, Screen-Space God-Rays, Shallow Disc-Bokeh DOF, Filmic Color Grading, Vignette, Grain
 * - Dual-Scene GPU Transitions: crossfade, wipe-left, wipe-right, radial-wipe, zoom-blur, glitch, displacement
 * Preserves full RGBA alpha when transparent export mode is active.
 */
export class WebGL2PostProcessor {
  private target: THREE.WebGLRenderTarget;
  private transitionTargetA: THREE.WebGLRenderTarget | undefined;
  private transitionTargetB: THREE.WebGLRenderTarget | undefined;
  private width: number;
  private height: number;
  private readonly quadScene = new THREE.Scene();
  private readonly quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quadGeo = new THREE.PlaneGeometry(2, 2);
  private readonly material: THREE.ShaderMaterial;
  private readonly transitionMaterial: THREE.ShaderMaterial;
  private readonly quadMesh: THREE.Mesh;

  constructor(width: number, height: number) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.target = new THREE.WebGLRenderTarget(this.width, this.height, {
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
        uResolution: { value: new THREE.Vector2(this.width, this.height) },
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

    this.transitionMaterial = new THREE.ShaderMaterial({
      vertexShader: VERTEX_SHADER,
      fragmentShader: TRANSITION_FRAGMENT_SHADER,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        tFrom: { value: null },
        tTo: { value: null },
        uProgress: { value: 0 },
        uMode: { value: 0 },
        uSeed: { value: 42 },
        uResolution: { value: new THREE.Vector2(this.width, this.height) }
      }
    });

    this.quadMesh = new THREE.Mesh(this.quadGeo, this.material);
    this.quadMesh.frustumCulled = false;
    this.quadScene.add(this.quadMesh);
  }

  getTransitionTarget(slot: 0 | 1): THREE.WebGLRenderTarget {
    const createTarget = () =>
      new THREE.WebGLRenderTarget(this.width, this.height, {
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false
      });
    if (slot === 0) {
      if (!this.transitionTargetA) this.transitionTargetA = createTarget();
      return this.transitionTargetA;
    }
    if (!this.transitionTargetB) this.transitionTargetB = createTarget();
    return this.transitionTargetB;
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.target.setSize(this.width, this.height);
    this.transitionTargetA?.setSize(this.width, this.height);
    this.transitionTargetB?.setSize(this.width, this.height);
    (this.material.uniforms.uResolution!.value as THREE.Vector2).set(this.width, this.height);
    (this.transitionMaterial.uniforms.uResolution!.value as THREE.Vector2).set(this.width, this.height);
  }

  renderWithPost(
    renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    params: GpuPostProcessParams,
    outputTarget: THREE.WebGLRenderTarget | null = null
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

    // Pass 2: Fullscreen GPU shader post-process to screen or transition target
    this.quadMesh.material = this.material;
    renderer.setRenderTarget(outputTarget);
    renderer.clear();
    renderer.render(this.quadScene, this.quadCam);
  }

  renderTransition(
    renderer: THREE.WebGLRenderer,
    type: ShaderTransitionType,
    progress: number,
    seed: number
  ): void {
    const fromTarget = this.getTransitionTarget(0);
    const toTarget = this.getTransitionTarget(1);
    const u = this.transitionMaterial.uniforms;
    u.tFrom!.value = fromTarget.texture;
    u.tTo!.value = toTarget.texture;
    u.uProgress!.value = Math.max(0, Math.min(1, progress));
    u.uMode!.value = TRANSITION_MODE_MAP[type] ?? 0;
    u.uSeed!.value = seed % 10000;

    this.quadMesh.material = this.transitionMaterial;
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(this.quadScene, this.quadCam);
    this.quadMesh.material = this.material;
  }

  dispose(): void {
    this.target.dispose();
    this.transitionTargetA?.dispose();
    this.transitionTargetB?.dispose();
    this.quadGeo.dispose();
    this.material.dispose();
    this.transitionMaterial.dispose();
  }
}
