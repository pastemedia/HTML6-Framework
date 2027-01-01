import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import type { AABB, LightIR, MaterialPreset, SceneIR, SceneNodeIR, Vec3, WeatherType } from "@omega/html6-ir";
import {
  computeFrameStateHash,
  createSeededRng,
  evaluateClipTime,
  evaluateSceneAtLocalFrame,
  type EvaluatedFrameState
} from "@omega/html6-timeline";
import { solveCameraPose } from "@omega/html6-camera";
import {
  evaluateSecondaryMotion,
  evaluateVisemeMorphs,
  parseVisemeTrack,
  solveActorLookAt,
  solveTwoBoneFootIK,
  type VisemeTrack
} from "@omega/html6-actors";
import {
  BoundedPassCache,
  buildRenderGraphPlan,
  computePassCacheKey,
  drawGraphicsToCanvas2D,
  drawOverlaysToCanvas2D,
  VideoLayerSurfaceManager,
  type CompositionGuideMode,
  type RenderGraphPlan
} from "@omega/html6-compositor";
import type { ThemePack } from "@omega/html6-themes";
import type { AssetResolver } from "@omega/html6-assets";
import { createProceduralBackdropMesh, updateProceduralBackdropMesh } from "./backdrop.js";
import { applyPerFrameMaterialState, applyThemeToObject } from "./materials.js";
import { isShaderTransition, WebGL2PostProcessor } from "./postprocess.js";
import type {
  AovRenderMode,
  FrameCaptureResult,
  RendererAdapter,
  RendererCapabilities,
  RendererInitOptions
} from "./contract.js";

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

interface LoadedGltfAsset {
  gltf: GLTF;
  bounds: AABB;
}

interface InstantiatedSceneObject {
  id: string;
  kind: "world" | "prop" | "actor" | "matte" | "cutout";
  numericId: number;
  root: THREE.Object3D;
  headNode?: THREE.Object3D;
  headRestRotation?: readonly [number, number, number];
  secondaryNodes?: Array<{ node: THREE.Object3D; rest: readonly [number, number, number] }>;
  legRig?: {
    leftUpper?: THREE.Object3D;
    leftLower?: THREE.Object3D;
    rightUpper?: THREE.Object3D;
    rightLower?: THREE.Object3D;
  };
  costume?: string;
  materialPreset?: MaterialPreset;
  mixer?: THREE.AnimationMixer;
  clips: Map<string, THREE.AnimationClip>;
  morphMeshes: THREE.Mesh[];
  bounds: AABB;
}

interface TrackedLight {
  light: THREE.Light;
  baseIntensity: number;
}

const WEATHER_PARTICLE_COUNT = 700;

function detectImageMime(pathOrUri: string): string {
  const lower = pathOrUri.toLowerCase();
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".avif")) return "image/avif";
  return "image/png";
}

function createSkyDome(theme: ThemePack): THREE.Mesh {
  const geo = new THREE.SphereGeometry(180, 24, 16);
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uTopColor: { value: new THREE.Color(theme.palette.skyTop) },
      uBottomColor: { value: new THREE.Color(theme.palette.skyBottom) }
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 uTopColor;
      uniform vec3 uBottomColor;
      varying vec3 vWorldPos;
      void main() {
        float h = clamp(normalize(vWorldPos).y * 1.4 + 0.15, 0.0, 1.0);
        vec3 col = mix(uBottomColor, uTopColor, pow(h, 0.72));
        gl_FragColor = vec4(col, 1.0);
      }
    `
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = "__h6_sky_dome";
  mesh.renderOrder = -100;
  return mesh;
}

function objectIdColor(numericId: number): THREE.Color {
  const r = ((numericId * 67) % 210 + 40) / 255;
  const g = ((numericId * 131) % 210 + 40) / 255;
  const b = ((numericId * 197) % 210 + 40) / 255;
  return new THREE.Color(r, g, b);
}

export class ThreeWebGL2Adapter implements RendererAdapter {
  readonly id = "three-webgl2";

  private renderer: THREE.WebGLRenderer | undefined;
  private postProcessor: WebGL2PostProcessor | undefined;
  private compositeCanvas: HTMLCanvasElement | undefined;
  private compositeCtx: CanvasRenderingContext2D | undefined;
  private crossfadeCanvas: HTMLCanvasElement | undefined;
  private crossfadeCtx: CanvasRenderingContext2D | undefined;
  private glCanvas: HTMLCanvasElement | undefined;
  private scene: THREE.Scene | undefined;
  private camera: THREE.PerspectiveCamera | undefined;
  private skyDome: THREE.Mesh | undefined;
  private backdropMesh: THREE.Mesh | undefined;
  private weatherPoints: THREE.Points | undefined;
  private weatherSeeds: Float32Array | undefined;
  private ktx2Loader: KTX2Loader | undefined;
  private theme?: ThemePack;
  private assetResolver?: AssetResolver;
  private graphPlan?: RenderGraphPlan;

  private width = 1280;
  private height = 720;
  private currentFrame = 0;
  private transparent = false;
  private aovMode: AovRenderMode = "beauty";
  private guideMode: CompositionGuideMode = "none";
  private tileViewport: { fullWidth: number; fullHeight: number; x: number; y: number; width: number; height: number } | undefined;

  private readonly gltfLoader = new GLTFLoader();
  private readonly videoManager = new VideoLayerSurfaceManager();
  private readonly loadedFontDataUris: Record<string, string> = {};
  private readonly loadedImageDataUris: Record<string, string> = {};
  private readonly loadedAssets = new Map<string, LoadedGltfAsset>();
  private readonly loadedTextures = new Map<string, THREE.Texture>();
  private readonly loadedVisemes = new Map<string, VisemeTrack>();
  private readonly sceneObjects = new Map<string, Map<string, InstantiatedSceneObject>>();
  private readonly sceneGroups = new Map<string, THREE.Group>();
  private readonly sceneLights = new Map<string, THREE.Group>();
  private readonly lightRefs = new Map<string, TrackedLight>();
  private readonly passCache = new BoundedPassCache<ImageData>(32 * 1024 * 1024);

  private readonly depthMat = new THREE.MeshDepthMaterial();
  private readonly normalMat = new THREE.MeshNormalMaterial();
  private readonly alphaMat = new THREE.MeshBasicMaterial({ color: "#ffffff" });

  private contextLostHandler?: (e: Event) => void;

  capabilities(): RendererCapabilities {
    const gl = this.renderer?.getContext();
    const maxTextureSize = gl ? Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) : 4096;
    return {
      backend: "webgl2",
      name: "Three.js WebGL2 Adapter (GPU Post + KTX2 + Meshopt + AOVs)",
      maxTextureSize,
      supportsFloatTextures: true,
      supportsShadows: true,
      supportsInstancing: true,
      supportedAovs: ["depth", "normals", "objectId", "motion", "alpha"],
      estimatedVramMB: 512
    };
  }

  async init(options: RendererInitOptions): Promise<void> {
    this.width = options.width;
    this.height = options.height;
    this.theme = options.theme;
    this.transparent = Boolean(options.transparent);
    if (options.assetResolver) {
      this.assetResolver = options.assetResolver;
    }

    this.graphPlan = buildRenderGraphPlan({
      width: options.width,
      height: options.height,
      quality: options.quality,
      shadowsEnabled: true
    });

    const targetCanvas = options.canvas ?? document.createElement("canvas");
    targetCanvas.width = options.width;
    targetCanvas.height = options.height;
    this.compositeCanvas = targetCanvas;
    const ctx2d = targetCanvas.getContext("2d", { willReadFrequently: true });
    if (!ctx2d) {
      throw new Error("Unable to acquire 2D compositing context on target canvas.");
    }
    this.compositeCtx = ctx2d;

    this.crossfadeCanvas = document.createElement("canvas");
    this.crossfadeCanvas.width = options.width;
    this.crossfadeCanvas.height = options.height;
    this.crossfadeCtx = this.crossfadeCanvas.getContext("2d") ?? undefined;

    this.glCanvas = document.createElement("canvas");
    this.glCanvas.width = this.graphPlan.width;
    this.glCanvas.height = this.graphPlan.height;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.glCanvas,
      antialias: true,
      alpha: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: options.preserveDrawingBuffer ?? true,
      powerPreference: "high-performance"
    });
    this.renderer.setSize(this.graphPlan.width, this.graphPlan.height, false);
    this.renderer.setClearColor(0x000000, this.transparent ? 0 : 1);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = options.theme.lightingDefaults.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.postProcessor = new WebGL2PostProcessor(this.graphPlan.width, this.graphPlan.height);

    // Wire Meshopt & KTX2 compressed asset decoders (Spec §12)
    try {
      this.gltfLoader.setMeshoptDecoder(MeshoptDecoder);
      this.ktx2Loader = new KTX2Loader();
      this.ktx2Loader.detectSupport(this.renderer);
      this.gltfLoader.setKTX2Loader(this.ktx2Loader);
    } catch {
      // Optional decoders fail gracefully in restricted environments
    }

    this.contextLostHandler = (e: Event) => {
      e.preventDefault();
    };
    this.glCanvas.addEventListener("webglcontextlost", this.contextLostHandler, false);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, options.width / options.height, 0.1, 500);

    this.skyDome = createSkyDome(options.theme);
    this.skyDome.visible = !this.transparent;
    this.scene.add(this.skyDome);

    this.backdropMesh = createProceduralBackdropMesh(this.graphPlan.width, this.graphPlan.height);
    this.scene.add(this.backdropMesh);

    const wGeo = new THREE.BufferGeometry();
    wGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(WEATHER_PARTICLE_COUNT * 3), 3));
    const wMat = new THREE.PointsMaterial({ color: "#e2f1ff", size: 0.08, transparent: true, opacity: 0.78 });
    this.weatherPoints = new THREE.Points(wGeo, wMat);
    this.weatherPoints.visible = false;
    this.scene.add(this.weatherPoints);

    this.applySceneAtmosphere(options.theme, 0.008);
  }

  private applySceneAtmosphere(theme: ThemePack, fogDensity = 0.008): void {
    if (!this.scene || !this.renderer) return;
    this.renderer.toneMappingExposure = theme.lightingDefaults.exposure;
    if (this.transparent) {
      this.scene.background = null;
      this.scene.fog = null;
      this.renderer.setClearColor(0x000000, 0);
      if (this.skyDome) this.skyDome.visible = false;
      return;
    }
    this.renderer.setClearColor(0x000000, 1);
    this.scene.background = new THREE.Color(theme.palette.skyTop);
    this.scene.fog = fogDensity > 0 ? new THREE.FogExp2(theme.palette.fog, fogDensity) : null;
    if (this.skyDome && this.skyDome.material instanceof THREE.ShaderMaterial) {
      this.skyDome.visible = true;
      this.skyDome.material.uniforms.uTopColor!.value = new THREE.Color(theme.palette.skyTop);
      this.skyDome.material.uniforms.uBottomColor!.value = new THREE.Color(theme.palette.skyBottom);
    }
  }

  private updateDeterministicWeather(weather: WeatherType, seed: number, timeSec: number, center: Vec3): void {
    if (!this.weatherPoints) return;
    if (weather === "clear") {
      this.weatherPoints.visible = false;
      return;
    }
    this.weatherPoints.visible = true;
    const mat = this.weatherPoints.material as THREE.PointsMaterial;
    if (weather === "rain") {
      mat.color.set("#c7e2ff");
      mat.size = 0.07;
      mat.opacity = 0.72;
    } else if (weather === "snow") {
      mat.color.set("#ffffff");
      mat.size = 0.12;
      mat.opacity = 0.88;
    } else {
      mat.color.set("#ffe5a3");
      mat.size = 0.09;
      mat.opacity = 0.6;
    }

    if (!this.weatherSeeds) {
      this.weatherSeeds = new Float32Array(WEATHER_PARTICLE_COUNT * 3);
      const rng = createSeededRng(seed, 555, 0);
      for (let i = 0; i < WEATHER_PARTICLE_COUNT * 3; i++) {
        this.weatherSeeds[i] = rng.next();
      }
    }

    const posAttr = this.weatherPoints.geometry.getAttribute("position") as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    const volumeW = 16;
    const volumeH = 10;

    for (let i = 0; i < WEATHER_PARTICLE_COUNT; i++) {
      const sx = this.weatherSeeds[i * 3]!;
      const sy = this.weatherSeeds[i * 3 + 1]!;
      const sz = this.weatherSeeds[i * 3 + 2]!;

      let x = center[0] + (sx - 0.5) * volumeW;
      let y: number;
      let z = center[2] + (sz - 0.5) * volumeW;

      if (weather === "rain") {
        y = ((sy * volumeH - timeSec * 9.5) % volumeH + volumeH) % volumeH;
        x += Math.sin(sy * 6.28) * 0.25;
      } else if (weather === "snow") {
        y = ((sy * volumeH - timeSec * 1.6) % volumeH + volumeH) % volumeH;
        x += Math.sin(timeSec * 1.4 + sx * 12) * 0.7;
        z += Math.cos(timeSec * 1.1 + sz * 12) * 0.5;
      } else {
        y = 0.3 + ((sy * 4.5 + Math.sin(timeSec * 0.7 + sx * 9) * 0.35) % 4.5);
        x += Math.sin(timeSec * 0.5 + sz * 8) * 0.6;
      }

      arr[i * 3] = x;
      arr[i * 3 + 1] = y;
      arr[i * 3 + 2] = z;
    }
    posAttr.needsUpdate = true;
  }

  private async loadMatteTexture(uri: string): Promise<THREE.Texture | undefined> {
    const existing = this.loadedTextures.get(uri);
    if (existing) return existing;
    if (!this.assetResolver) return undefined;
    try {
      const loaded = await this.assetResolver.resolve(uri);
      const copy = new Uint8Array(loaded.bytes.byteLength);
      copy.set(loaded.bytes);
      const mime = detectImageMime(loaded.entry?.path ?? loaded.uri);
      const blob = new Blob([copy.buffer], { type: mime });
      let tex: THREE.Texture;
      if (typeof createImageBitmap === "function" && mime !== "image/svg+xml") {
        const bitmap = await createImageBitmap(blob);
        tex = new THREE.Texture(bitmap);
      } else {
        const url = URL.createObjectURL(blob);
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
          const el = new Image();
          el.onload = () => {
            URL.revokeObjectURL(url);
            resolve(el);
          };
          el.onerror = (err) => {
            URL.revokeObjectURL(url);
            reject(err);
          };
          el.src = url;
        });
        tex = new THREE.Texture(img);
      }
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      this.loadedTextures.set(uri, tex);
      return tex;
    } catch {
      return undefined;
    }
  }

  private async loadGltfAsset(uri: string): Promise<LoadedGltfAsset | undefined> {
    const existing = this.loadedAssets.get(uri);
    if (existing) return existing;

    if (!this.assetResolver) return undefined;
    try {
      const loaded = await this.assetResolver.resolve(uri);
      const arrayBuf = loaded.bytes.buffer.slice(
        loaded.bytes.byteOffset,
        loaded.bytes.byteOffset + loaded.bytes.byteLength
      ) as ArrayBuffer;

      const gltf = await new Promise<GLTF>((resolve, reject) => {
        this.gltfLoader.parse(arrayBuf, "", resolve, reject);
      });

      const box = new THREE.Box3().setFromObject(gltf.scene);
      const bounds: AABB = box.isEmpty()
        ? { min: [-0.5, 0, -0.5], max: [0.5, 1.7, 0.5] }
        : {
            min: [box.min.x, box.min.y, box.min.z],
            max: [box.max.x, box.max.y, box.max.z]
          };

      const record: LoadedGltfAsset = { gltf, bounds };
      this.loadedAssets.set(uri, record);
      return record;
    } catch {
      return undefined;
    }
  }

  private createFallbackMesh(
    kind: "world" | "prop" | "actor" | "matte" | "cutout",
    id: string,
    matteW = 36,
    matteH = 20,
    matteTex?: THREE.Texture,
    srcHint = "",
    cutoutShadow = true
  ): THREE.Object3D {
    const group = new THREE.Group();
    group.name = id;
    if (kind === "matte") {
      const mat = new THREE.MeshBasicMaterial({
        color: matteTex ? "#ffffff" : "#7aa0c4",
        ...(matteTex ? { map: matteTex, transparent: true } : {}),
        side: THREE.DoubleSide
      });
      if (matteTex) mat.userData.__h6PreserveAlpha = true;
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(matteW, matteH), mat);
      plane.position.y = matteH * 0.4;
      group.add(plane);
    } else if (kind === "cutout") {
      const planeMat = new THREE.MeshBasicMaterial({
        color: matteTex ? "#ffffff" : "#f4ebd0",
        ...(matteTex ? { map: matteTex, transparent: true, alphaTest: 0.01 } : {}),
        side: THREE.DoubleSide
      });
      if (matteTex) planeMat.userData.__h6PreserveAlpha = true;
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(matteW, matteH), planeMat);
      group.add(plane);

      if (cutoutShadow) {
        const shadowMat = new THREE.MeshBasicMaterial({
          color: "#0b1120",
          ...(matteTex ? { map: matteTex } : {}),
          transparent: true,
          opacity: 0.28,
          depthWrite: false,
          side: THREE.DoubleSide
        });
        shadowMat.userData.__h6PreserveAlpha = true;
        shadowMat.userData.__h6BaseOpacity = 0.28;
        const shadowPlane = new THREE.Mesh(new THREE.PlaneGeometry(matteW, matteH), shadowMat);
        shadowPlane.position.set(0.06, -0.06, -0.04);
        group.add(shadowPlane);
      }
    } else if (kind === "world") {
      const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(40, 40),
        new THREE.MeshStandardMaterial({ color: "#6e8b5c", roughness: 0.9 })
      );
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      group.add(ground);
    } else if (kind === "actor") {
      const body = new THREE.Mesh(
        new THREE.CapsuleGeometry(0.28, 0.9, 6, 12),
        new THREE.MeshStandardMaterial({ color: "#4f7cac", roughness: 0.7 })
      );
      body.position.y = 0.85;
      const head = new THREE.Mesh(
        new THREE.SphereGeometry(0.2, 16, 12),
        new THREE.MeshStandardMaterial({ color: "#f1c27d", roughness: 0.65 })
      );
      head.name = "Head";
      head.position.y = 1.55;
      group.add(body, head);
    } else {
      const lower = srcHint.toLowerCase();
      let geo: THREE.BufferGeometry;
      let yOffset = 0.5;
      if (lower.includes("procedural-knot") || lower.includes("torus-knot")) {
        geo = new THREE.TorusKnotGeometry(0.58, 0.19, 96, 20);
        yOffset = 0.85;
      } else if (lower.includes("procedural-torus")) {
        geo = new THREE.TorusGeometry(0.62, 0.24, 24, 64);
        yOffset = 0.85;
      } else if (lower.includes("procedural-sphere")) {
        geo = new THREE.SphereGeometry(0.62, 48, 36);
        yOffset = 0.68;
      } else if (lower.includes("procedural-icosahedron") || lower.includes("procedural-crystal")) {
        geo = new THREE.IcosahedronGeometry(0.66, 0);
        yOffset = 0.72;
      } else {
        geo = new THREE.BoxGeometry(1, 1, 1);
      }
      const mesh = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({ color: "#d97757", roughness: 0.7 })
      );
      mesh.position.y = yOffset;
      group.add(mesh);
    }
    return group;
  }

  private buildSceneLights(sceneIr: SceneNodeIR, theme: ThemePack): THREE.Group {
    const group = new THREE.Group();
    const hemi = new THREE.HemisphereLight(theme.palette.skyTop, theme.palette.ambient, 0.75);
    group.add(hemi);

    const lightsToBuild: LightIR[] =
      sceneIr.lights.length > 0
        ? sceneIr.lights
        : [
            {
              id: `${sceneIr.id}_default_key`,
              preset: theme.lightingDefaults.preset,
              color: theme.palette.keyLight,
              intensity: 1.25,
              castShadow: true,
              shadowSoftness: theme.lightingDefaults.shadowSoftness,
              styles: {}
            }
          ];

    for (const l of lightsToBuild) {
      const color = new THREE.Color(l.color || theme.palette.keyLight);
      if (l.preset === "ambient") {
        const amb = new THREE.AmbientLight(color, l.intensity * 0.6);
        group.add(amb);
        this.lightRefs.set(l.id, { light: amb, baseIntensity: l.intensity * 0.6 });
        continue;
      }

      const dir = new THREE.DirectionalLight(color, l.intensity);
      let pos: Vec3 = l.position ?? [8, 12, 8];
      if (!l.position) {
        if (l.preset === "dawn") pos = [-14, 4.5, 8];
        else if (l.preset === "noon") pos = [2, 18, 3];
        else if (l.preset === "golden-hour") pos = [14, 5.5, 9];
        else if (l.preset === "dusk") pos = [14, 3.5, -8];
        else if (l.preset === "moonlight") pos = [-8, 14, -6];
        else if (l.preset === "neon") pos = [6, 6, 8];
        else if (l.preset === "noir") pos = [9, 7, 3];
        else if (l.preset === "overcast") pos = [2, 16, 4];
      }
      dir.position.set(pos[0], pos[1], pos[2]);
      dir.castShadow = l.castShadow;
      dir.shadow.mapSize.set(1024, 1024);
      dir.shadow.radius = Math.max(1, l.shadowSoftness * 6);
      dir.shadow.camera.near = 0.5;
      dir.shadow.camera.far = 60;
      dir.shadow.camera.left = -16;
      dir.shadow.camera.right = 16;
      dir.shadow.camera.top = 16;
      dir.shadow.camera.bottom = -16;
      dir.shadow.bias = -0.0005;
      group.add(dir);
      this.lightRefs.set(l.id, { light: dir, baseIntensity: l.intensity });

      const fillColor = l.preset === "neon" ? new THREE.Color("#f472b6") : new THREE.Color(theme.palette.fillLight);
      const fill = new THREE.DirectionalLight(fillColor, l.intensity * (l.preset === "neon" ? 0.65 : 0.35));
      fill.position.set(-pos[0], Math.max(3, pos[1] * 0.6), -pos[2] * 0.5);
      group.add(fill);
    }

    return group;
  }

  async loadScene(ir: SceneIR, signal?: AbortSignal): Promise<void> {
    if (!this.scene || !this.theme) {
      throw new Error("ThreeWebGL2Adapter.init() must be called before loadScene().");
    }

    for (const grp of this.sceneGroups.values()) this.scene.remove(grp);
    for (const lgrp of this.sceneLights.values()) this.scene.remove(lgrp);
    this.sceneGroups.clear();
    this.sceneLights.clear();
    this.sceneObjects.clear();
    this.lightRefs.clear();
    this.passCache.clear();
    this.weatherSeeds = undefined;

    let numericCounter = 1;

    for (const sceneIr of ir.scenes) {
      if (signal?.aborted) throw new DOMException("Scene load aborted", "AbortError");

      const sGroup = new THREE.Group();
      sGroup.name = `scene:${sceneIr.id}`;
      sGroup.visible = false;
      const objMap = new Map<string, InstantiatedSceneObject>();

      for (const layer of sceneIr.layers) {
        for (const item of layer.items) {
          if (signal?.aborted) throw new DOMException("Scene load aborted", "AbortError");

          let root: THREE.Object3D;
          const clips = new Map<string, THREE.AnimationClip>();
          let bounds: AABB = { min: [-0.5, 0, -0.5], max: [0.5, 1.7, 0.5] };

          const matPresetRaw = item.styles["--h6-material-preset"];
          const materialPreset: MaterialPreset | undefined =
            matPresetRaw === "glass" ||
            matPresetRaw === "holographic" ||
            matPresetRaw === "chrome" ||
            matPresetRaw === "halftone" ||
            matPresetRaw === "wireframe-glow"
              ? matPresetRaw
              : undefined;

          if (item.kind === "matte") {
            const matteTex = await this.loadMatteTexture(item.src);
            root = this.createFallbackMesh("matte", item.id, item.width, item.height, matteTex);
          } else if (item.kind === "cutout") {
            const cutoutTex = await this.loadMatteTexture(item.src);
            root = this.createFallbackMesh(
              "cutout",
              item.id,
              item.width,
              item.height,
              cutoutTex,
              item.src,
              item.shadow ?? true
            );
            bounds = {
              min: [-item.width * 0.5, -item.height * 0.5, -0.05],
              max: [item.width * 0.5, item.height * 0.5, 0.05]
            };
          } else {
            const loaded = await this.loadGltfAsset(item.src);
            if (loaded) {
              root = SkeletonUtils.clone(loaded.gltf.scene);
              bounds = loaded.bounds;
              for (const clip of loaded.gltf.animations) {
                clips.set(clip.name.toLowerCase(), clip);
              }
            } else {
              root = this.createFallbackMesh(item.kind, item.id, 36, 20, undefined, item.src);
            }
            const costume = item.kind === "actor" ? item.costume : undefined;
            applyThemeToObject(root, this.theme, costume, materialPreset);
          }

          const morphMeshes: THREE.Mesh[] = [];
          let headNode: THREE.Object3D | undefined;
          let headRestRotation: readonly [number, number, number] | undefined;
          const secondaryNodes: Array<{ node: THREE.Object3D; rest: readonly [number, number, number] }> = [];
          const legRig: NonNullable<InstantiatedSceneObject["legRig"]> = {};
          root.traverse((n) => {
            if (n.name === "Head" && !headNode) {
              headNode = n;
              headRestRotation = [n.rotation.x, n.rotation.y, n.rotation.z];
            }
            if (n.name === "Scarf" || n.name === "Cape" || n.name === "HairTail") {
              secondaryNodes.push({ node: n, rest: [n.rotation.x, n.rotation.y, n.rotation.z] });
            }
            if (n.name === "LeftUpperLeg") legRig.leftUpper = n;
            if (n.name === "LeftLowerLeg") legRig.leftLower = n;
            if (n.name === "RightUpperLeg") legRig.rightUpper = n;
            if (n.name === "RightLowerLeg") legRig.rightLower = n;
            if (n instanceof THREE.Mesh && n.morphTargetInfluences && n.morphTargetDictionary) {
              morphMeshes.push(n);
            }
          });

          const mixer = clips.size > 0 ? new THREE.AnimationMixer(root) : undefined;
          sGroup.add(root);
          objMap.set(item.id, {
            id: item.id,
            kind: item.kind,
            numericId: numericCounter++,
            root,
            ...(headNode ? { headNode } : {}),
            ...(headRestRotation ? { headRestRotation } : {}),
            ...(secondaryNodes.length > 0 ? { secondaryNodes } : {}),
            ...(legRig.leftUpper || legRig.rightUpper ? { legRig } : {}),
            ...(item.kind === "actor" && item.costume ? { costume: item.costume } : {}),
            ...(materialPreset ? { materialPreset } : {}),
            ...(mixer ? { mixer } : {}),
            clips,
            morphMeshes,
            bounds
          });
        }
      }

      for (const dlg of sceneIr.timeline.dialogues) {
        if (dlg.visemesSrc && this.assetResolver && !this.loadedVisemes.has(dlg.visemesSrc)) {
          try {
            const loadedV = await this.assetResolver.resolve(dlg.visemesSrc);
            const text = new TextDecoder().decode(loadedV.bytes);
            this.loadedVisemes.set(dlg.visemesSrc, parseVisemeTrack(text, dlg.lang));
          } catch {
            // Optional viseme fallback
          }
        }
      }

      // Preload declarative <h6-video> character/footage layers for deterministic frame seeking
      for (const vid of sceneIr.videos ?? []) {
        if (signal?.aborted) throw new DOMException("Scene load aborted", "AbortError");
        try {
          if (this.assetResolver) {
            const loadedVid = await this.assetResolver.resolve(vid.src);
            const extPath = (loadedVid.entry?.path ?? loadedVid.uri).toLowerCase();
            const mime = extPath.endsWith(".mp4")
              ? "video/mp4"
              : extPath.endsWith(".mov")
                ? "video/quicktime"
                : "video/webm";
            await this.videoManager.loadVideo(vid.src, loadedVid.bytes, mime);
          } else {
            await this.videoManager.loadVideo(vid.src);
          }
        } catch {
          // Optional fallback if video asset is unavailable
        }
      }

      // Preload embedded @font-face and image cutout assets referenced by <h6-graphic>
      for (const gfx of sceneIr.graphics ?? []) {
        if (gfx.fontSrc && !gfx.fontSrc.startsWith("data:") && !this.loadedFontDataUris[gfx.fontSrc] && this.assetResolver) {
          try {
            const loadedFont = await this.assetResolver.resolve(gfx.fontSrc);
            const extPath = (loadedFont.entry?.path ?? loadedFont.uri).toLowerCase();
            const mime = extPath.endsWith(".ttf")
              ? "font/ttf"
              : extPath.endsWith(".otf")
                ? "font/otf"
                : "font/woff2";
            this.loadedFontDataUris[gfx.fontSrc] = `data:${mime};base64,${uint8ToBase64(loadedFont.bytes)}`;
          } catch {
            // Optional font fallback
          }
        }
        if (this.assetResolver && gfx.imageAssets) {
          for (const imgUri of gfx.imageAssets) {
            if (!imgUri || imgUri.startsWith("data:") || this.loadedImageDataUris[imgUri]) continue;
            try {
              const loadedImg = await this.assetResolver.resolve(imgUri);
              const mime = detectImageMime(loadedImg.entry?.path ?? loadedImg.uri);
              this.loadedImageDataUris[imgUri] = `data:${mime};base64,${uint8ToBase64(loadedImg.bytes)}`;
            } catch {
              // Optional image fallback
            }
          }
        }
      }

      const lGroup = this.buildSceneLights(sceneIr, this.theme);
      lGroup.visible = false;

      this.scene.add(sGroup);
      this.scene.add(lGroup);
      this.sceneGroups.set(sceneIr.id, sGroup);
      this.sceneLights.set(sceneIr.id, lGroup);
      this.sceneObjects.set(sceneIr.id, objMap);
    }
  }

  setTheme(theme: ThemePack): void {
    this.theme = theme;
    this.passCache.clear();
    this.applySceneAtmosphere(theme);
    for (const objMap of this.sceneObjects.values()) {
      for (const inst of objMap.values()) {
        if (inst.kind !== "matte" && inst.kind !== "cutout") {
          applyThemeToObject(inst.root, theme, inst.costume, inst.materialPreset);
        }
      }
    }
  }

  setAovMode(mode: AovRenderMode): void {
    this.aovMode = mode;
    this.passCache.clear();
  }

  setGuides(mode: CompositionGuideMode): void {
    this.guideMode = mode;
    this.passCache.clear();
  }

  setTileViewport(tile: { fullWidth: number; fullHeight: number; x: number; y: number; width: number; height: number } | undefined): void {
    this.tileViewport = tile;
    this.passCache.clear();
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.passCache.clear();
    if (this.compositeCanvas) {
      this.compositeCanvas.width = width;
      this.compositeCanvas.height = height;
    }
    if (this.crossfadeCanvas) {
      this.crossfadeCanvas.width = width;
      this.crossfadeCanvas.height = height;
    }
    const scale = this.graphPlan?.renderScale ?? 1;
    const rw = Math.max(16, Math.round(width * scale));
    const rh = Math.max(16, Math.round(height * scale));
    if (this.renderer) {
      this.renderer.setSize(rw, rh, false);
    }
    this.postProcessor?.resize(rw, rh);
    if (this.camera) {
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
    }
  }

  private renderScenePassToGl(
    state: EvaluatedFrameState,
    ir: SceneIR,
    outputTarget: THREE.WebGLRenderTarget | null = null
  ): { aperture?: number; hasCinemaSub: boolean } {
    if (!this.renderer || !this.scene || !this.camera || !this.theme) {
      throw new Error("Renderer not initialized.");
    }

    for (const [sid, grp] of this.sceneGroups.entries()) {
      grp.visible = sid === state.sceneId;
    }
    for (const [sid, lgrp] of this.sceneLights.entries()) {
      lgrp.visible = sid === state.sceneId;
    }

    const sceneIr = ir.scenes.find((s) => s.id === state.sceneId);
    const objMap = this.sceneObjects.get(state.sceneId);
    if (!sceneIr || !objMap) return { hasCinemaSub: false };

    // Dynamic fog density reset on every frame (prevents fog leaks across scenes)
    this.applySceneAtmosphere(this.theme, state.fogDensity ?? 0.008);

    // ALWAYS reset light intensities to base IR values before applying keyframe overrides (fixes backward-seek leak)
    for (const [lightId, tracked] of this.lightRefs.entries()) {
      const ov = state.lightOverrides[lightId];
      tracked.light.intensity = ov?.intensity !== undefined ? ov.intensity : tracked.baseIntensity;
    }

    // Solve camera pose first so matte parallax & weather can use camera coordinates
    const activeCamId = state.activeShot?.shot.camera ?? sceneIr.cameras[0]?.id;
    const camIr = sceneIr.cameras.find((c) => c.id === activeCamId) ?? {
      id: "default",
      focalLengthMm: 50,
      sensorWidthMm: 36,
      near: 0.1,
      far: 500,
      framing: "wide" as const,
      motion: "static" as const,
      styles: {}
    };

    const primaryTargetState = camIr.target ? state.objects[camIr.target] : undefined;
    const primaryTargetInst = camIr.target ? objMap.get(camIr.target) : undefined;
    const secondaryTargetState = camIr.secondaryTarget ? state.objects[camIr.secondaryTarget] : undefined;
    const camOv = state.cameraOverrides[camIr.id];
    const flResolved = camOv?.focalLengthMm ?? state.activeShot?.shot.focalLengthMm;

    const fullAspect = this.tileViewport
      ? this.tileViewport.fullWidth / this.tileViewport.fullHeight
      : this.width / this.height;

    const pose = solveCameraPose({
      camera: camIr,
      aspect: fullAspect,
      progress: state.activeShot?.progress ?? 0,
      elapsedSeconds: state.activeShot?.elapsedSeconds ?? state.sceneLocalSeconds,
      seed: state.seed,
      ...(state.activeShot ? { motionOverride: state.activeShot.shot.motion } : {}),
      ...(state.activeShot?.shot.framing ? { framingOverride: state.activeShot.shot.framing } : {}),
      ...(flResolved !== undefined ? { focalLengthOverrideMm: flResolved } : {}),
      ...(primaryTargetState ? { targetPosition: primaryTargetState.transform.position } : {}),
      ...(primaryTargetInst ? { targetBounds: primaryTargetInst.bounds } : {}),
      ...(secondaryTargetState ? { secondaryPosition: secondaryTargetState.transform.position } : {})
    });

    // Update transforms, leak-free material overrides, skeletal loop/additive, look-at, matte parallax, and morphs
    for (const [objId, evalObj] of Object.entries(state.objects)) {
      const inst = objMap.get(objId);
      if (!inst) continue;

      inst.root.visible = evalObj.transform.visible && evalObj.opacity > 0.001;
      if (inst.kind === "matte") {
        const parallax = evalObj.matteParallax ?? 0.3;
        inst.root.position.set(
          evalObj.transform.position[0] + pose.position[0] * (1 - parallax),
          evalObj.transform.position[1] + pose.position[1] * (1 - parallax) * 0.25,
          evalObj.transform.position[2]
        );
      } else if (inst.kind === "cutout") {
        const parallax = evalObj.cutoutParallax ?? 0;
        inst.root.position.set(
          evalObj.transform.position[0] + (parallax !== 0 ? pose.position[0] * (1 - parallax) : 0),
          evalObj.transform.position[1] + (parallax !== 0 ? pose.position[1] * (1 - parallax) * 0.25 : 0),
          evalObj.transform.position[2]
        );
      } else {
        inst.root.position.set(
          evalObj.transform.position[0],
          evalObj.transform.position[1],
          evalObj.transform.position[2]
        );
      }
      inst.root.rotation.set(
        (evalObj.transform.rotation[0] * Math.PI) / 180,
        (evalObj.transform.rotation[1] * Math.PI) / 180,
        (evalObj.transform.rotation[2] * Math.PI) / 180
      );
      inst.root.scale.set(
        evalObj.transform.scale[0],
        evalObj.transform.scale[1],
        evalObj.transform.scale[2]
      );

      // Always apply & reset opacity/roughness/metalness/shader-time so backward seeking never leaks state
      applyPerFrameMaterialState(inst.root, evalObj.opacity, evalObj.roughness, evalObj.metalness, state.timeSeconds);

      // Skeletal animation evaluation honoring exact loop mode (once/repeat/pingpong) and additive blending
      if (inst.mixer) {
        inst.mixer.stopAllAction();
        if (evalObj.actions.length > 0) {
          for (const act of evalObj.actions) {
            const clip = inst.clips.get(act.clip.toLowerCase());
            if (!clip) continue;
            const action = inst.mixer.clipAction(clip);
            action.reset();
            action.enabled = true;
            action.blendMode = act.additive ? THREE.AdditiveAnimationBlendMode : THREE.NormalAnimationBlendMode;
            action.setEffectiveWeight(act.weight);
            action.play();
            action.time = evaluateClipTime(act.clipTimeSeconds, clip.duration, 1, act.loop);
          }
          inst.mixer.update(0);
        } else {
          const idleClip = inst.clips.get("idle") ?? inst.clips.values().next().value;
          if (idleClip) {
            const action = inst.mixer.clipAction(idleClip);
            action.reset();
            action.enabled = true;
            action.blendMode = THREE.NormalAnimationBlendMode;
            action.setEffectiveWeight(1);
            action.play();
            inst.mixer.setTime(state.sceneLocalSeconds);
          }
        }
      }

      // Apply head look-at or reset to rest pose (fixes backward-seek stale head rotation!)
      if (inst.headNode) {
        if (evalObj.lookAtTarget) {
          const targetObj = state.objects[evalObj.lookAtTarget];
          if (targetObj) {
            const aim = solveActorLookAt(
              evalObj.transform.position,
              evalObj.transform.rotation[1],
              targetObj.transform.position
            );
            inst.headNode.rotation.y = (aim.headYawDeg * Math.PI) / 180;
            inst.headNode.rotation.x = (-aim.headPitchDeg * Math.PI) / 180;
          }
        } else if (inst.headRestRotation && evalObj.actions.length === 0 && !inst.mixer) {
          inst.headNode.rotation.set(inst.headRestRotation[0], inst.headRestRotation[1], inst.headRestRotation[2]);
        }
      }

      // Deterministic cloth/hair secondary motion (always derived from rest pose + frame time)
      if (inst.secondaryNodes && inst.secondaryNodes.length > 0) {
        const isMoving = evalObj.actions.some((a) => a.clip.toLowerCase() === "walk" || a.clip.toLowerCase() === "run");
        const sec = evaluateSecondaryMotion(
          state.timeSeconds,
          state.seed + inst.numericId * 31,
          isMoving ? [0, 0, 1.2] : [0, 0, 0.1]
        );
        for (const entry of inst.secondaryNodes) {
          entry.node.rotation.set(
            entry.rest[0] + sec.pitchRad,
            entry.rest[1] + sec.yawRad,
            entry.rest[2] + sec.rollRad
          );
        }
      }

      // Analytical 2-bone Foot IK knee-bend grounding when an actor is elevated slightly or crouching
      if (inst.legRig && inst.kind === "actor") {
        const yPos = evalObj.transform.position[1];
        if (yPos < -0.01 && inst.legRig.leftLower && inst.legRig.rightLower) {
          const ik = solveTwoBoneFootIK([0, 0.74 + yPos, 0], [0, 0, 0], 0.37, 0.37, 0);
          inst.legRig.leftLower.rotation.x = Math.max(inst.legRig.leftLower.rotation.x, ik.kneeBendRad);
          inst.legRig.rightLower.rotation.x = Math.max(inst.legRig.rightLower.rotation.x, ik.kneeBendRad);
        }
      }

      const combinedMorphs: Record<string, number> = { ...evalObj.morphWeights };
      for (const dlg of state.activeDialogues) {
        if (dlg.actor === objId && dlg.visemesSrc) {
          const track = this.loadedVisemes.get(dlg.visemesSrc);
          if (track) {
            const localSec = ((state.sceneLocalFrame - dlg.startFrame) * ir.film.fps.den) / ir.film.fps.num;
            Object.assign(combinedMorphs, evaluateVisemeMorphs(track, localSec));
          }
        }
      }

      for (const mesh of inst.morphMeshes) {
        const dict = mesh.morphTargetDictionary;
        const infl = mesh.morphTargetInfluences;
        if (!dict || !infl) continue;
        infl.fill(0);
        for (const [mName, weight] of Object.entries(combinedMorphs)) {
          const idx = dict[mName];
          if (idx !== undefined) {
            infl[idx] = Math.max(0, Math.min(1, weight));
          }
        }
      }
    }

    this.camera.fov = pose.vfovDeg;
    this.camera.aspect = fullAspect;
    this.camera.near = pose.near;
    this.camera.far = pose.far;
    if (this.tileViewport) {
      this.camera.setViewOffset(
        this.tileViewport.fullWidth,
        this.tileViewport.fullHeight,
        this.tileViewport.x,
        this.tileViewport.y,
        this.tileViewport.width,
        this.tileViewport.height
      );
    } else {
      this.camera.clearViewOffset();
    }
    this.camera.position.set(pose.position[0], pose.position[1], pose.position[2]);
    this.camera.up.set(pose.up[0], pose.up[1], pose.up[2]);
    this.camera.lookAt(pose.lookAt[0], pose.lookAt[1], pose.lookAt[2]);
    this.camera.updateProjectionMatrix();

    this.updateDeterministicWeather(state.weather, state.seed, state.timeSeconds, pose.lookAt);
    this.renderWithAov(this.scene, this.camera, objMap, state, ir, camOv?.aperture, outputTarget);

    return {
      ...(camOv?.aperture !== undefined ? { aperture: camOv.aperture } : {}),
      hasCinemaSub: state.activeSubtitles.some((s) => s.position === "cinema")
    };
  }

  private renderWithAov(
    scene: THREE.Scene,
    camera: THREE.PerspectiveCamera,
    objMap: Map<string, InstantiatedSceneObject>,
    state: EvaluatedFrameState,
    ir: SceneIR,
    aperture?: number,
    outputTarget: THREE.WebGLRenderTarget | null = null
  ): void {
    if (!this.renderer) return;
    const isTransparent = this.transparent || Boolean(ir.film.transparent);
    if (this.aovMode === "beauty") {
      if (isTransparent) {
        if (this.skyDome) this.skyDome.visible = false;
        if (this.backdropMesh) this.backdropMesh.visible = false;
        scene.background = null;
        scene.fog = null;
        this.renderer.setClearColor(0x000000, 0);
      } else if (state.backdrop && this.backdropMesh) {
        if (this.skyDome) this.skyDome.visible = false;
        scene.background = null;
        this.backdropMesh.visible = true;
        updateProceduralBackdropMesh(
          this.backdropMesh,
          state.backdrop,
          state.sceneLocalSeconds,
          state.seed,
          this.glCanvas?.width ?? this.width,
          this.glCanvas?.height ?? this.height
        );
      } else {
        if (this.backdropMesh) this.backdropMesh.visible = false;
        if (this.skyDome) this.skyDome.visible = true;
      }
      scene.overrideMaterial = null;
      if (this.postProcessor && this.theme) {
        const bloomEff = state.activeEffects.find((e) => e.type === "bloom");
        const flareEff = state.activeEffects.find((e) => e.type === "god-rays" || e.type === "lens-flare");
        const vignetteEff = state.activeEffects.find((e) => e.type === "vignette");
        const grainEff = state.activeEffects.find((e) => e.type === "film-grain" || e.type === "grain");
        const fps = ir.film.fps.num / ir.film.fps.den;
        const flareT = flareEff
          ? Math.max(0, Math.min(1, (state.sceneLocalFrame - flareEff.startFrame) / Math.max(1, flareEff.endFrame - flareEff.startFrame)))
          : 0.5;
        const dofAmount = aperture !== undefined && aperture <= 2.8 ? Math.max(0, (2.8 - aperture) / 1.8) : 0;

        this.postProcessor.renderWithPost(
          this.renderer,
          scene,
          camera,
          {
            bloomIntensity: bloomEff ? bloomEff.intensity : 0,
            godRaysIntensity: flareEff ? flareEff.intensity * 0.75 : 0,
            godRaysColor: String(flareEff?.params.color ?? "#ffd166"),
            godRaysOrigin: [0.35 + flareT * 0.3, 0.72 + Math.sin((state.sceneLocalFrame / Math.max(1, fps)) * 1.4) * 0.04],
            dofAmount,
            vignetteIntensity: vignetteEff ? vignetteEff.intensity : this.theme.postDefaults.vignette,
            grainIntensity: grainEff ? grainEff.intensity : this.theme.postDefaults.grain,
            colorGrade: state.colorGrade,
            frameSeed: state.seed + state.frame * 31,
            transparent: isTransparent
          },
          outputTarget
        );
      } else {
        this.renderer.setRenderTarget(outputTarget);
        this.renderer.render(scene, camera);
        this.renderer.setRenderTarget(null);
      }
      return;
    }

    const prevBg = scene.background;
    const prevFog = scene.fog;
    if (this.skyDome) this.skyDome.visible = false;
    if (this.backdropMesh) this.backdropMesh.visible = false;
    scene.background = new THREE.Color(this.aovMode === "motion" ? "#808080" : "#000000");
    scene.fog = null;

    if (this.aovMode === "depth") {
      scene.overrideMaterial = this.depthMat;
      this.renderer.render(scene, camera);
      scene.overrideMaterial = null;
    } else if (this.aovMode === "normals") {
      scene.overrideMaterial = this.normalMat;
      this.renderer.render(scene, camera);
      scene.overrideMaterial = null;
    } else if (this.aovMode === "alpha") {
      scene.overrideMaterial = this.alphaMat;
      this.renderer.render(scene, camera);
      scene.overrideMaterial = null;
    } else if (this.aovMode === "objectId" || this.aovMode === "motion") {
      const prevState =
        this.aovMode === "motion" && state.sceneLocalFrame > 0
          ? evaluateSceneAtLocalFrame(
              ir,
              ir.scenes.find((s) => s.id === state.sceneId)!,
              state.sceneLocalFrame - 1,
              false
            )
          : undefined;

      const saved: Array<{ mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[] }> = [];
      const tempMats: THREE.MeshBasicMaterial[] = [];

      for (const inst of objMap.values()) {
        let color: THREE.Color;
        if (this.aovMode === "objectId") {
          color = objectIdColor(inst.numericId);
        } else {
          // Encode per-object world/screen velocity delta into R/G channels around 0.5 neutral gray
          const curObj = state.objects[inst.id];
          const prevObj = prevState?.objects[inst.id];
          const dx = curObj && prevObj ? curObj.transform.position[0] - prevObj.transform.position[0] : 0;
          const dy = curObj && prevObj ? curObj.transform.position[1] - prevObj.transform.position[1] : 0;
          const dz = curObj && prevObj ? curObj.transform.position[2] - prevObj.transform.position[2] : 0;
          const r = Math.max(0, Math.min(1, 0.5 + dx * 4));
          const g = Math.max(0, Math.min(1, 0.5 + dy * 4));
          const b = Math.max(0, Math.min(1, 0.5 + dz * 4));
          color = new THREE.Color(r, g, b);
        }

        const mat = new THREE.MeshBasicMaterial({ color });
        tempMats.push(mat);
        inst.root.traverse((n) => {
          if (n instanceof THREE.Mesh && n.userData.__h6Outline !== true) {
            saved.push({ mesh: n, mat: n.material });
            n.material = mat;
          }
        });
      }
      this.renderer.render(scene, camera);
      for (const s of saved) s.mesh.material = s.mat;
      for (const m of tempMats) m.dispose();
    } else {
      this.renderer.render(scene, camera);
    }

    scene.background = prevBg;
    scene.fog = prevFog;
    if (this.skyDome) this.skyDome.visible = !isTransparent;
  }

  async renderFrame(state: EvaluatedFrameState, ir: SceneIR): Promise<void> {
    if (!this.renderer || !this.scene || !this.camera || !this.compositeCtx || !this.glCanvas || !this.theme) {
      throw new Error("Renderer not initialized.");
    }

    this.currentFrame = state.frame;
    const isTransparent = this.transparent || Boolean(ir.film.transparent);

    // Check BoundedPassCache for identical static/repeated frames (skip when tiled)
    const cacheKey = !this.tileViewport
      ? computePassCacheKey({
          geometryHash: ir.metadata.irHash ?? ir.film.id,
          materialHash: this.theme.id,
          cameraHash: `${this.aovMode}:${this.guideMode}:${isTransparent ? "alpha" : "opaque"}:${this.width}x${this.height}`,
          lightingHash: state.sceneId,
          timeDependencyHash: computeFrameStateHash(state),
          rendererId: this.id,
          quality: ir.film.quality
        })
      : undefined;

    if (cacheKey) {
      const cachedImg = this.passCache.get(cacheKey);
      if (cachedImg && cachedImg.width === this.width && cachedImg.height === this.height) {
        this.compositeCtx.putImageData(cachedImg, 0, 0);
        return;
      }
    }

    const tr = state.activeTransition;
    const isGpuTransition =
      this.aovMode === "beauty" &&
      Boolean(tr && isShaderTransition(tr.transition.type));

    let passMeta: { aperture?: number; hasCinemaSub: boolean } = { hasCinemaSub: false };

    this.compositeCtx.clearRect(0, 0, this.width, this.height);

    // Optional background <h6-video> plate behind 3D stage
    if (this.aovMode === "beauty" && state.activeVideos.length > 0) {
      await this.videoManager.drawVideosForLayer(
        this.compositeCtx,
        state.activeVideos,
        "background",
        this.width,
        this.height
      );
    }

    if (isGpuTransition && tr && isShaderTransition(tr.transition.type)) {
      // TRUE dual-scene GPU WebGL2 shader transition (crossfade, wipe-left, wipe-right, radial-wipe, zoom-blur, glitch, displacement)
      const fromSc = ir.scenes.find((s) => s.id === tr.fromSceneId);
      const toSc = ir.scenes.find((s) => s.id === tr.toSceneId);
      if (fromSc && toSc && this.postProcessor) {
        const fromState = evaluateSceneAtLocalFrame(ir, fromSc, tr.fromSceneFrame, false);
        const toState = evaluateSceneAtLocalFrame(ir, toSc, tr.toSceneFrame, false);

        this.renderScenePassToGl(fromState, ir, this.postProcessor.getTransitionTarget(0));
        passMeta = this.renderScenePassToGl(toState, ir, this.postProcessor.getTransitionTarget(1));
        this.postProcessor.renderTransition(
          this.renderer,
          tr.transition.type,
          tr.progress,
          state.seed + state.frame * 17
        );
        this.compositeCtx.drawImage(this.glCanvas, 0, 0, this.width, this.height);
      } else if (fromSc && toSc && this.crossfadeCanvas && this.crossfadeCtx) {
        const fromState = evaluateSceneAtLocalFrame(ir, fromSc, tr.fromSceneFrame, false);
        const toState = evaluateSceneAtLocalFrame(ir, toSc, tr.toSceneFrame, false);
        this.renderScenePassToGl(fromState, ir);
        this.crossfadeCtx.clearRect(0, 0, this.width, this.height);
        this.crossfadeCtx.drawImage(this.glCanvas, 0, 0, this.width, this.height);
        passMeta = this.renderScenePassToGl(toState, ir);
        this.compositeCtx.save();
        this.compositeCtx.globalAlpha = 1;
        this.compositeCtx.drawImage(this.crossfadeCanvas, 0, 0, this.width, this.height);
        this.compositeCtx.globalAlpha = Math.max(0, Math.min(1, tr.progress));
        this.compositeCtx.drawImage(this.glCanvas, 0, 0, this.width, this.height);
        this.compositeCtx.restore();
      } else {
        passMeta = this.renderScenePassToGl(state, ir);
        this.compositeCtx.drawImage(this.glCanvas, 0, 0, this.width, this.height);
      }
    } else {
      passMeta = this.renderScenePassToGl(state, ir);
      this.compositeCtx.drawImage(this.glCanvas, 0, 0, this.width, this.height);
    }

    if (this.aovMode === "beauty") {
      let fadeAlpha = 0;
      if (tr && (tr.transition.type === "fade" || tr.transition.type === "dip-to-black")) {
        fadeAlpha = tr.fromSceneId === state.sceneId ? tr.progress : 1 - tr.progress;
      }

      const sceneIr = ir.scenes.find((s) => s.id === state.sceneId);
      const vignetteEff = state.activeEffects.find((e) => e.type === "vignette");
      const bloomEff = state.activeEffects.find((e) => e.type === "bloom");
      const grainEff = state.activeEffects.find((e) => e.type === "film-grain" || e.type === "grain");
      const guidesFromCss = (sceneIr?.styles["--h6-guides"] ?? ir.film.styles?.["--h6-guides"]) as CompositionGuideMode | undefined;
      const hasLetterboxEffect = state.activeEffects.some((e) => e.type === "letterbox");

      const sharedOverlayOpts = {
        width: this.width,
        height: this.height,
        theme: this.theme,
        subtitles: state.activeSubtitles,
        effects: state.activeEffects,
        sceneLocalFrame: state.sceneLocalFrame,
        fps: ir.film.fps.num / ir.film.fps.den,
        sceneSeed: state.seed,
        ...(vignetteEff ? { vignetteIntensity: vignetteEff.intensity } : {}),
        ...(bloomEff ? { bloomIntensity: bloomEff.intensity } : {}),
        ...(grainEff ? { grainIntensity: grainEff.intensity } : {}),
        colorGrade: state.colorGrade,
        guides: this.guideMode !== "none" ? this.guideMode : (guidesFromCss ?? "none"),
        fadeBlackAlpha: fadeAlpha,
        letterbox: passMeta.hasCinemaSub || hasLetterboxEffect,
        transparent: isTransparent,
        skipPostPasses: Boolean(this.postProcessor),
        frameSeed: state.seed + state.frame * 31,
        ...(state.bpm !== undefined ? { bpm: state.bpm } : {})
      };

      // Pass A: Aerial VFX (fireworks, flares, shockwave rings) behind midground character video
      drawOverlaysToCanvas2D(this.compositeCtx, { ...sharedOverlayOpts, layerPass: "pre-video" });

      // Pass B: Midground <h6-video> (user's transparent/chroma-keyed character inside the 3D stage)
      if (state.activeVideos.length > 0) {
        await this.videoManager.drawVideosForLayer(
          this.compositeCtx,
          state.activeVideos,
          "midground",
          this.width,
          this.height
        );
      }

      // Pass C: Foreground confetti, letterbox, kinetic titles, subtitles, guides, transitions
      drawOverlaysToCanvas2D(this.compositeCtx, { ...sharedOverlayOpts, layerPass: "post-video" });

      // Pass D: Sandboxed HTML/CSS/SVG <h6-graphic> layers (with deterministic @keyframes, @font-face & image inlining)
      if (state.activeGraphics.length > 0) {
        await drawGraphicsToCanvas2D(this.compositeCtx, state.activeGraphics, this.width, this.height, {
          fontDataUris: this.loadedFontDataUris,
          imageDataUris: this.loadedImageDataUris
        });
      }

      // Pass D2: Post-graphic kinetic VFX (directional motion-blur & beat-flash over typography)
      drawOverlaysToCanvas2D(this.compositeCtx, { ...sharedOverlayOpts, layerPass: "post-graphic" });

      // Pass E: Foreground <h6-video> clips on top of graphics if declared
      if (state.activeVideos.length > 0) {
        await this.videoManager.drawVideosForLayer(
          this.compositeCtx,
          state.activeVideos,
          "foreground",
          this.width,
          this.height
        );
      }
    }

    if (cacheKey) {
      const imgData = this.compositeCtx.getImageData(0, 0, this.width, this.height);
      this.passCache.set(cacheKey, imgData, imgData.data.byteLength);
    }
  }

  async captureFrame(format: "rgba" | "png-data-url" = "png-data-url"): Promise<FrameCaptureResult> {
    if (!this.compositeCanvas || !this.compositeCtx) {
      throw new Error("Renderer not initialized.");
    }
    if (format === "rgba") {
      const img = this.compositeCtx.getImageData(0, 0, this.width, this.height);
      return {
        frame: this.currentFrame,
        width: this.width,
        height: this.height,
        rgba: new Uint8Array(img.data.buffer)
      };
    }
    return {
      frame: this.currentFrame,
      width: this.width,
      height: this.height,
      pngDataUrl: this.compositeCanvas.toDataURL("image/png")
    };
  }

  getAllocatedResourceCount(): { geometries: number; materials: number; textures: number } {
    if (!this.renderer) return { geometries: 0, materials: 0, textures: 0 };
    const uniqueMats = new Set<THREE.Material>();
    for (const grp of this.sceneGroups.values()) {
      grp.traverse((n) => {
        if (n instanceof THREE.Mesh) {
          const mats = Array.isArray(n.material) ? n.material : [n.material];
          for (const m of mats) uniqueMats.add(m);
        }
      });
    }
    return {
      geometries: this.renderer.info.memory.geometries,
      materials: uniqueMats.size,
      textures: this.renderer.info.memory.textures
    };
  }

  dispose(): void {
    if (this.glCanvas && this.contextLostHandler) {
      this.glCanvas.removeEventListener("webglcontextlost", this.contextLostHandler);
    }
    for (const grp of this.sceneGroups.values()) {
      grp.traverse((n) => {
        if (n instanceof THREE.Mesh) {
          n.geometry.dispose();
          const mats = Array.isArray(n.material) ? n.material : [n.material];
          for (const m of mats) m.dispose();
        }
      });
    }
    for (const tex of this.loadedTextures.values()) tex.dispose();
    this.loadedTextures.clear();
    this.ktx2Loader?.dispose();
    this.postProcessor?.dispose();
    this.postProcessor = undefined;
    this.videoManager.dispose();
    this.skyDome?.geometry.dispose();
    if (this.skyDome?.material instanceof THREE.Material) this.skyDome.material.dispose();
    this.backdropMesh?.geometry.dispose();
    if (this.backdropMesh?.material instanceof THREE.Material) this.backdropMesh.material.dispose();
    this.backdropMesh = undefined;
    this.weatherPoints?.geometry.dispose();
    if (this.weatherPoints?.material instanceof THREE.Material) this.weatherPoints.material.dispose();
    this.depthMat.dispose();
    this.normalMat.dispose();
    this.alphaMat.dispose();
    this.passCache.clear();
    this.sceneGroups.clear();
    this.sceneLights.clear();
    this.sceneObjects.clear();
    this.lightRefs.clear();
    this.loadedAssets.clear();
    this.loadedVisemes.clear();
    this.renderer?.dispose();
    this.renderer = undefined;
    this.scene = undefined;
    this.camera = undefined;
  }
}

export function createThreeWebGL2Adapter(): RendererAdapter {
  return new ThreeWebGL2Adapter();
}
