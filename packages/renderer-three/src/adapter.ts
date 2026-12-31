import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import type { AABB, LightIR, SceneIR, SceneNodeIR, Vec3, WeatherType } from "@omega/html6-ir";
import { createSeededRng, type EvaluatedFrameState } from "@omega/html6-timeline";
import { solveCameraPose } from "@omega/html6-camera";
import {
  evaluateVisemeMorphs,
  parseVisemeTrack,
  solveActorLookAt,
  type VisemeTrack
} from "@omega/html6-actors";
import {
  buildRenderGraphPlan,
  drawOverlaysToCanvas2D,
  type CompositionGuideMode,
  type RenderGraphPlan
} from "@omega/html6-compositor";
import type { ThemePack } from "@omega/html6-themes";
import type { AssetResolver } from "@omega/html6-assets";
import { applyThemeToObject } from "./materials.js";
import type {
  AovRenderMode,
  FrameCaptureResult,
  RendererAdapter,
  RendererCapabilities,
  RendererInitOptions
} from "./contract.js";

interface LoadedGltfAsset {
  gltf: GLTF;
  bounds: AABB;
}

interface InstantiatedSceneObject {
  id: string;
  numericId: number;
  root: THREE.Object3D;
  headNode?: THREE.Object3D;
  mixer?: THREE.AnimationMixer;
  clips: Map<string, THREE.AnimationClip>;
  morphMeshes: THREE.Mesh[];
  bounds: AABB;
}

const WEATHER_PARTICLE_COUNT = 700;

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
  private compositeCanvas: HTMLCanvasElement | undefined;
  private compositeCtx: CanvasRenderingContext2D | undefined;
  private glCanvas: HTMLCanvasElement | undefined;
  private scene: THREE.Scene | undefined;
  private camera: THREE.PerspectiveCamera | undefined;
  private skyDome: THREE.Mesh | undefined;
  private weatherPoints: THREE.Points | undefined;
  private weatherSeeds: Float32Array | undefined;
  private theme?: ThemePack;
  private assetResolver?: AssetResolver;
  private graphPlan?: RenderGraphPlan;

  private width = 1280;
  private height = 720;
  private currentFrame = 0;
  private aovMode: AovRenderMode = "beauty";
  private guideMode: CompositionGuideMode = "none";

  private readonly gltfLoader = new GLTFLoader();
  private readonly loadedAssets = new Map<string, LoadedGltfAsset>();
  private readonly loadedVisemes = new Map<string, VisemeTrack>();
  private readonly sceneObjects = new Map<string, Map<string, InstantiatedSceneObject>>();
  private readonly sceneGroups = new Map<string, THREE.Group>();
  private readonly sceneLights = new Map<string, THREE.Group>();
  private readonly lightRefs = new Map<string, THREE.Light>();

  private readonly depthMat = new THREE.MeshDepthMaterial();
  private readonly normalMat = new THREE.MeshNormalMaterial();
  private readonly alphaMat = new THREE.MeshBasicMaterial({ color: "#ffffff" });

  private contextLostHandler?: (e: Event) => void;

  capabilities(): RendererCapabilities {
    const gl = this.renderer?.getContext();
    const maxTextureSize = gl ? Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) : 4096;
    return {
      backend: "webgl2",
      name: "Three.js WebGL2 Adapter",
      maxTextureSize,
      supportsFloatTextures: true,
      supportsShadows: true,
      supportsInstancing: true,
      supportedAovs: ["depth", "normals", "objectId", "alpha"],
      estimatedVramMB: 512
    };
  }

  async init(options: RendererInitOptions): Promise<void> {
    this.width = options.width;
    this.height = options.height;
    this.theme = options.theme;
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
    const ctx2d = targetCanvas.getContext("2d");
    if (!ctx2d) {
      throw new Error("Unable to acquire 2D compositing context on target canvas.");
    }
    this.compositeCtx = ctx2d;

    this.glCanvas = document.createElement("canvas");
    this.glCanvas.width = this.graphPlan.width;
    this.glCanvas.height = this.graphPlan.height;

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.glCanvas,
      antialias: true,
      alpha: false,
      preserveDrawingBuffer: options.preserveDrawingBuffer ?? true,
      powerPreference: "high-performance"
    });
    this.renderer.setSize(this.graphPlan.width, this.graphPlan.height, false);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = options.theme.lightingDefaults.exposure;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.contextLostHandler = (e: Event) => {
      e.preventDefault();
    };
    this.glCanvas.addEventListener("webglcontextlost", this.contextLostHandler, false);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, options.width / options.height, 0.1, 500);

    // Gradient sky dome
    this.skyDome = createSkyDome(options.theme);
    this.scene.add(this.skyDome);

    // Deterministic weather particle pool
    const wGeo = new THREE.BufferGeometry();
    wGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(WEATHER_PARTICLE_COUNT * 3), 3));
    const wMat = new THREE.PointsMaterial({ color: "#e2f1ff", size: 0.08, transparent: true, opacity: 0.78 });
    this.weatherPoints = new THREE.Points(wGeo, wMat);
    this.weatherPoints.visible = false;
    this.scene.add(this.weatherPoints);

    this.applySceneAtmosphere(options.theme);
  }

  private applySceneAtmosphere(theme: ThemePack): void {
    if (!this.scene || !this.renderer) return;
    this.scene.background = new THREE.Color(theme.palette.skyTop);
    this.scene.fog = new THREE.FogExp2(theme.palette.fog, 0.008);
    this.renderer.toneMappingExposure = theme.lightingDefaults.exposure;
    if (this.skyDome && this.skyDome.material instanceof THREE.ShaderMaterial) {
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

    // Lazily precompute deterministic particle anchor seeds (3 floats per particle)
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
        // Golden drifting dust motes
        y = 0.3 + ((sy * 4.5 + Math.sin(timeSec * 0.7 + sx * 9) * 0.35) % 4.5);
        x += Math.sin(timeSec * 0.5 + sz * 8) * 0.6;
      }

      arr[i * 3] = x;
      arr[i * 3 + 1] = y;
      arr[i * 3 + 2] = z;
    }
    posAttr.needsUpdate = true;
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

  private createFallbackMesh(kind: "world" | "prop" | "actor" | "matte", id: string, matteW = 36, matteH = 20): THREE.Object3D {
    const group = new THREE.Group();
    group.name = id;
    if (kind === "matte") {
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(matteW, matteH),
        new THREE.MeshBasicMaterial({ color: "#7aa0c4", side: THREE.DoubleSide })
      );
      plane.position.y = matteH * 0.4;
      group.add(plane);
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
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(1, 1, 1),
        new THREE.MeshStandardMaterial({ color: "#d97757", roughness: 0.7 })
      );
      box.position.y = 0.5;
      group.add(box);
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
        this.lightRefs.set(l.id, amb);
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
      dir.shadow.camera.near = 0.5;
      dir.shadow.camera.far = 60;
      dir.shadow.camera.left = -16;
      dir.shadow.camera.right = 16;
      dir.shadow.camera.top = 16;
      dir.shadow.camera.bottom = -16;
      dir.shadow.bias = -0.0005;
      group.add(dir);
      this.lightRefs.set(l.id, dir);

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

          const loaded = item.kind !== "matte" ? await this.loadGltfAsset(item.src) : undefined;
          let root: THREE.Object3D;
          const clips = new Map<string, THREE.AnimationClip>();
          let bounds: AABB = { min: [-0.5, 0, -0.5], max: [0.5, 1.7, 0.5] };

          if (loaded) {
            root = SkeletonUtils.clone(loaded.gltf.scene);
            bounds = loaded.bounds;
            for (const clip of loaded.gltf.animations) {
              clips.set(clip.name.toLowerCase(), clip);
            }
          } else {
            root = this.createFallbackMesh(
              item.kind,
              item.id,
              item.kind === "matte" ? item.width : undefined,
              item.kind === "matte" ? item.height : undefined
            );
          }

          if (item.kind !== "matte") {
            applyThemeToObject(root, this.theme);
          }

          const morphMeshes: THREE.Mesh[] = [];
          let headNode: THREE.Object3D | undefined;
          root.traverse((n) => {
            if (n.name === "Head" && !headNode) headNode = n;
            if (n instanceof THREE.Mesh && n.morphTargetInfluences && n.morphTargetDictionary) {
              morphMeshes.push(n);
            }
          });

          const mixer = clips.size > 0 ? new THREE.AnimationMixer(root) : undefined;
          sGroup.add(root);
          objMap.set(item.id, {
            id: item.id,
            numericId: numericCounter++,
            root,
            ...(headNode ? { headNode } : {}),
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
    this.applySceneAtmosphere(theme);
    for (const grp of this.sceneGroups.values()) {
      applyThemeToObject(grp, theme);
    }
  }

  setAovMode(mode: AovRenderMode): void {
    this.aovMode = mode;
  }

  setGuides(mode: CompositionGuideMode): void {
    this.guideMode = mode;
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    if (this.compositeCanvas) {
      this.compositeCanvas.width = width;
      this.compositeCanvas.height = height;
    }
    const scale = this.graphPlan?.renderScale ?? 1;
    const rw = Math.max(16, Math.round(width * scale));
    const rh = Math.max(16, Math.round(height * scale));
    if (this.renderer) {
      this.renderer.setSize(rw, rh, false);
    }
    if (this.camera) {
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
    }
  }

  private renderWithAov(scene: THREE.Scene, camera: THREE.PerspectiveCamera, objMap: Map<string, InstantiatedSceneObject>): void {
    if (!this.renderer) return;
    if (this.aovMode === "beauty") {
      if (this.skyDome) this.skyDome.visible = true;
      scene.overrideMaterial = null;
      this.renderer.render(scene, camera);
      return;
    }

    const prevBg = scene.background;
    const prevFog = scene.fog;
    if (this.skyDome) this.skyDome.visible = false;
    scene.background = new THREE.Color("#000000");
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
    } else if (this.aovMode === "objectId") {
      // Temporarily swap per-object flat unique ID materials
      const saved: Array<{ mesh: THREE.Mesh; mat: THREE.Material | THREE.Material[] }> = [];
      const tempMats: THREE.MeshBasicMaterial[] = [];
      for (const inst of objMap.values()) {
        const idMat = new THREE.MeshBasicMaterial({ color: objectIdColor(inst.numericId) });
        tempMats.push(idMat);
        inst.root.traverse((n) => {
          if (n instanceof THREE.Mesh && n.userData.__h6Outline !== true) {
            saved.push({ mesh: n, mat: n.material });
            n.material = idMat;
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
    if (this.skyDome) this.skyDome.visible = true;
  }

  async renderFrame(state: EvaluatedFrameState, ir: SceneIR): Promise<void> {
    if (!this.renderer || !this.scene || !this.camera || !this.compositeCtx || !this.glCanvas || !this.theme) {
      throw new Error("Renderer not initialized.");
    }

    this.currentFrame = state.frame;

    for (const [sid, grp] of this.sceneGroups.entries()) {
      grp.visible = sid === state.sceneId;
    }
    for (const [sid, lgrp] of this.sceneLights.entries()) {
      lgrp.visible = sid === state.sceneId;
    }

    const sceneIr = ir.scenes.find((s) => s.id === state.sceneId);
    const objMap = this.sceneObjects.get(state.sceneId);
    if (!sceneIr || !objMap) return;

    // Apply light keyframe intensity overrides
    for (const [lightId, ov] of Object.entries(state.lightOverrides)) {
      const l = this.lightRefs.get(lightId);
      if (l && ov.intensity !== undefined) l.intensity = ov.intensity;
    }

    // Update transforms, multi-action blended animations, actor look-at, opacity, and morph/visemes
    for (const [objId, evalObj] of Object.entries(state.objects)) {
      const inst = objMap.get(objId);
      if (!inst) continue;

      inst.root.visible = evalObj.transform.visible && evalObj.opacity > 0.001;
      inst.root.position.set(
        evalObj.transform.position[0],
        evalObj.transform.position[1],
        evalObj.transform.position[2]
      );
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

      // Apply opacity if < 1
      if (evalObj.opacity < 0.999) {
        inst.root.traverse((n) => {
          if (n instanceof THREE.Mesh && n.userData.__h6Outline !== true) {
            const mats = Array.isArray(n.material) ? n.material : [n.material];
            for (const m of mats) {
              m.transparent = true;
              m.opacity = evalObj.opacity;
            }
          }
        });
      }

      // Evaluate simultaneous skeletal actions deterministically with blend weights
      if (inst.mixer) {
        inst.mixer.stopAllAction();
        if (evalObj.actions.length > 0) {
          for (const act of evalObj.actions) {
            const clip = inst.clips.get(act.clip.toLowerCase());
            if (!clip) continue;
            const action = inst.mixer.clipAction(clip);
            action.reset();
            action.enabled = true;
            action.setEffectiveWeight(act.weight);
            action.play();
            action.time = clip.duration > 0 ? act.clipTimeSeconds % clip.duration : act.clipTimeSeconds;
          }
          inst.mixer.update(0);
        } else {
          const idleClip = inst.clips.get("idle") ?? inst.clips.values().next().value;
          if (idleClip) {
            const action = inst.mixer.clipAction(idleClip);
            action.reset();
            action.enabled = true;
            action.setEffectiveWeight(1);
            action.play();
            inst.mixer.setTime(state.sceneLocalSeconds);
          }
        }
      }

      // Apply anatomical head look-at aiming when configured
      if (evalObj.lookAtTarget && inst.headNode) {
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
      }

      // Combined morph targets (emotion + explicit visemes)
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

    // Solve camera pose (including keyframe focal-length overrides)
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
    const flKeyframed = state.cameraOverrides[camIr.id]?.focalLengthMm;
    const flResolved = flKeyframed ?? state.activeShot?.shot.focalLengthMm;

    const pose = solveCameraPose({
      camera: camIr,
      aspect: this.width / this.height,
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

    this.camera.fov = pose.vfovDeg;
    this.camera.aspect = this.width / this.height;
    this.camera.near = pose.near;
    this.camera.far = pose.far;
    this.camera.position.set(pose.position[0], pose.position[1], pose.position[2]);
    this.camera.up.set(pose.up[0], pose.up[1], pose.up[2]);
    this.camera.lookAt(pose.lookAt[0], pose.lookAt[1], pose.lookAt[2]);
    this.camera.updateProjectionMatrix();

    // Update deterministic weather particles centered near lookAt
    this.updateDeterministicWeather(state.weather, state.seed, state.timeSeconds, pose.lookAt);

    // WebGL2 render pass (beauty or selected AOV)
    this.renderWithAov(this.scene, this.camera, objMap);

    // Composite WebGL frame + 2D overlays
    this.compositeCtx.clearRect(0, 0, this.width, this.height);
    this.compositeCtx.drawImage(this.glCanvas, 0, 0, this.width, this.height);

    if (this.aovMode === "beauty") {
      let fadeAlpha = 0;
      if (state.activeTransition) {
        const tr = state.activeTransition;
        if (tr.transition.type === "fade" || tr.transition.type === "dip-to-black" || tr.transition.type === "crossfade") {
          fadeAlpha = tr.fromSceneId === state.sceneId ? tr.progress : 1 - tr.progress;
        }
      }

      const vignetteEff = state.activeEffects.find((e) => e.type === "vignette");
      const bloomEff = state.activeEffects.find((e) => e.type === "bloom");
      const grainEff = state.activeEffects.find((e) => e.type === "film-grain" || e.type === "grain");
      const hasCinemaSub = state.activeSubtitles.some((s) => s.position === "cinema");
      const guidesFromCss = (ir.film.styles?.["--h6-guides"] ?? sceneIr.styles["--h6-guides"]) as CompositionGuideMode | undefined;

      drawOverlaysToCanvas2D(this.compositeCtx, {
        width: this.width,
        height: this.height,
        theme: this.theme,
        subtitles: state.activeSubtitles,
        ...(vignetteEff ? { vignetteIntensity: vignetteEff.intensity } : {}),
        ...(bloomEff ? { bloomIntensity: bloomEff.intensity } : {}),
        ...(grainEff ? { grainIntensity: grainEff.intensity } : {}),
        colorGrade: state.colorGrade,
        guides: this.guideMode !== "none" ? this.guideMode : (guidesFromCss ?? "none"),
        fadeBlackAlpha: fadeAlpha,
        letterbox: hasCinemaSub,
        frameSeed: state.seed + state.frame * 31
      });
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
    return {
      geometries: this.renderer.info.memory.geometries,
      materials: this.sceneObjects.size,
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
    this.skyDome?.geometry.dispose();
    if (this.skyDome?.material instanceof THREE.Material) this.skyDome.material.dispose();
    this.weatherPoints?.geometry.dispose();
    if (this.weatherPoints?.material instanceof THREE.Material) this.weatherPoints.material.dispose();
    this.depthMat.dispose();
    this.normalMat.dispose();
    this.alphaMat.dispose();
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
