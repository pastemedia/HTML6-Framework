import {
  canonicalJsonStringify,
  frameToSeconds,
  isFrameInRange,
  sha256String,
  type ActionIR,
  type BackdropIR,
  type ColorGradePreset,
  type DialogueIR,
  type EffectIR,
  type GraphicIR,
  type KeyframeIR,
  type KeyframeProperty,
  type LoopMode,
  type MaterialPreset,
  type SceneIR,
  type SceneNodeIR,
  type ShotIR,
  type TransformIR,
  type TransitionIR,
  type Vec3,
  type VideoLayerIR,
  type WeatherType
} from "@omega/html6-ir";
import { computeBlendWeight, computePaperBoilOffset, easeValue, lerp, lerpVec3, quantizeFrame } from "./interpolation.js";
import { bakeMultiBodyPhysics, sampleBakedPhysics, type BakedPhysicsTrack, type RigidBodyConfig } from "./physics.js";

export interface ActiveActionState {
  actionId: string;
  clip: string;
  clipTimeSeconds: number;
  loop: LoopMode;
  weight: number;
  additive: boolean;
  priority: number;
  emotion?: string;
}

export interface EvaluatedObjectState {
  id: string;
  kind: "world" | "prop" | "actor" | "matte" | "cutout";
  src: string;
  transform: TransformIR;
  opacity: number;
  roughness?: number;
  metalness?: number;
  materialPreset?: MaterialPreset;
  costume?: string;
  matteDepth?: number;
  matteParallax?: number;
  matteWidth?: number;
  matteHeight?: number;
  cutoutWidth?: number;
  cutoutHeight?: number;
  cutoutParallax?: number;
  cutoutShadow?: boolean;
  posterizeFps?: number;
  emotion: string;
  lookAtTarget?: string;
  actions: ActiveActionState[];
  morphWeights: Record<string, number>;
}

export interface ActiveShotState {
  shot: ShotIR;
  progress: number; // [0, 1] across shot duration
  elapsedSeconds: number;
}

export interface ActiveTransitionState {
  transition: TransitionIR;
  progress: number; // [0, 1]
  fromSceneId: string;
  toSceneId: string;
  fromSceneFrame: number;
  toSceneFrame: number;
}

export interface ActiveSubtitleState {
  dialogueId: string;
  actor: string;
  text: string;
  lang: string;
  position: "bottom" | "top" | "cinema";
}

export interface ActiveGraphicState {
  graphic: GraphicIR;
  progress: number; // [0..1]
  elapsedSeconds: number;
  durationSeconds: number;
  bpm?: number;
}

export interface ActiveVideoState {
  video: VideoLayerIR;
  mediaTimeSeconds: number;
  progress: number; // [0..1]
  elapsedSeconds: number;
  durationSeconds: number;
}

export interface EvaluatedFrameState {
  frame: number;
  timeSeconds: number;
  sceneId: string;
  sceneLocalFrame: number;
  sceneLocalSeconds: number;
  bpm?: number;
  activeShot?: ActiveShotState;
  activeTransition?: ActiveTransitionState;
  objects: Record<string, EvaluatedObjectState>;
  cameraOverrides: Record<string, { focalLengthMm?: number; aperture?: number }>;
  lightOverrides: Record<string, { intensity?: number }>;
  activeDialogues: DialogueIR[];
  activeSubtitles: ActiveSubtitleState[];
  activeEffects: EffectIR[];
  activeGraphics: ActiveGraphicState[];
  activeVideos: ActiveVideoState[];
  backdrop?: BackdropIR;
  weather: WeatherType;
  colorGrade: ColorGradePreset;
  fogDensity?: number;
  seed: number;
}

// Weak-cached baked physics tracks per SceneIR so seeking is O(1) and deterministic
const bakedPhysicsCache = new WeakMap<SceneIR, Map<string, BakedPhysicsTrack>>();

function getBakedPhysicsForProp(ir: SceneIR, scene: SceneNodeIR, propId: string): BakedPhysicsTrack | undefined {
  let sceneMap = bakedPhysicsCache.get(ir);
  if (!sceneMap) {
    sceneMap = new Map();
    bakedPhysicsCache.set(ir, sceneMap);
  }
  const key = `${scene.id}:${propId}`;
  const cached = sceneMap.get(key);
  if (cached) return cached;

  const configs: RigidBodyConfig[] = [];
  for (const layer of scene.layers) {
    for (const item of layer.items) {
      if (item.kind === "prop" && item.physics) {
        configs.push({
          id: item.id,
          mode: item.physics.mode,
          initialPosition: item.transform.position,
          ...(item.physics.velocity ? { initialVelocity: item.physics.velocity } : {}),
          mass: item.physics.mass,
          restitution: item.physics.restitution,
          linearDamping: item.physics.linearDamping,
          groundY: item.physics.groundY,
          radius: item.physics.radius
        });
      }
    }
  }
  if (configs.length === 0) return undefined;
  const baked = bakeMultiBodyPhysics(configs, scene.durationFrames, ir.film.fps);
  for (const [id, track] of baked.entries()) {
    sceneMap.set(`${scene.id}:${id}`, track);
  }
  return sceneMap.get(key);
}

function getEmotionMorphs(emotion: string): Record<string, number> {
  switch (emotion) {
    case "happy":
      return { smile: 0.85, browUp: 0.2 };
    case "sad":
      return { frown: 0.75, browInnerUp: 0.5 };
    case "angry":
      return { browDown: 0.85, frown: 0.5 };
    case "surprised":
      return { browUp: 0.9, jawOpen: 0.45 };
    default:
      return {};
  }
}

function sampleKeyframeTrack(
  keyframes: readonly KeyframeIR[],
  target: string,
  property: KeyframeProperty,
  localFrame: number
): number | Vec3 | undefined {
  const track = keyframes
    .filter((k) => k.target === target && k.property === property)
    .sort((a, b) => a.frame - b.frame);
  if (track.length === 0) return undefined;
  if (localFrame <= track[0]!.frame) return track[0]!.value;
  const last = track[track.length - 1]!;
  if (localFrame >= last.frame) return last.value;

  for (let i = 0; i < track.length - 1; i++) {
    const k0 = track[i]!;
    const k1 = track[i + 1]!;
    if (localFrame >= k0.frame && localFrame < k1.frame) {
      const span = Math.max(1, k1.frame - k0.frame);
      const t = (localFrame - k0.frame) / span;
      const eased = easeValue(t, k0.interpolation, k0.bezier);
      if (Array.isArray(k0.value) && Array.isArray(k1.value)) {
        return lerpVec3(k0.value as Vec3, k1.value as Vec3, eased);
      }
      return lerp(Number(k0.value), Number(k1.value), eased);
    }
  }
  return last.value;
}

export function findSceneForFrame(ir: SceneIR, frame: number): SceneNodeIR {
  const clamped = Math.max(0, Math.min(Math.max(0, ir.film.totalFrames - 1), Math.trunc(frame)));
  for (const scene of ir.scenes) {
    if (isFrameInRange(clamped, scene.startFrame, scene.endFrame)) {
      return scene;
    }
  }
  return ir.scenes[ir.scenes.length - 1]!;
}

/**
 * Deterministically evaluates a specific scene at a local frame index.
 * Used directly by dual-scene crossfade transitions as well as normal frame evaluation.
 */
export function evaluateSceneAtLocalFrame(
  ir: SceneIR,
  scene: SceneNodeIR,
  rawLocalFrame: number,
  includeTransition = true
): EvaluatedFrameState {
  const fps = ir.film.fps;
  const sceneLocalFrame = Math.max(0, Math.min(Math.max(0, scene.durationFrames - 1), Math.trunc(rawLocalFrame)));
  const frame = scene.startFrame + sceneLocalFrame;
  const timeSeconds = frameToSeconds(frame, fps);
  const sceneLocalSeconds = frameToSeconds(sceneLocalFrame, fps);
  const keyframes = scene.timeline.keyframes ?? [];

  const activeShots = scene.timeline.shots.filter((s) =>
    isFrameInRange(sceneLocalFrame, s.startFrame, s.endFrame)
  );
  activeShots.sort((a, b) => a.priority - b.priority);
  const chosenShot = activeShots[activeShots.length - 1];
  const activeShot: ActiveShotState | undefined = chosenShot
    ? {
        shot: chosenShot,
        progress:
          chosenShot.endFrame - chosenShot.startFrame <= 1
            ? 0
            : (sceneLocalFrame - chosenShot.startFrame) / (chosenShot.endFrame - chosenShot.startFrame - 1),
        elapsedSeconds: frameToSeconds(sceneLocalFrame - chosenShot.startFrame, fps)
      }
    : undefined;

  let activeTransition: ActiveTransitionState | undefined;
  if (includeTransition) {
    for (const tr of ir.transitions) {
      if (tr.durationFrames <= 0 || tr.type === "cut") continue;
      const fromSc = ir.scenes.find((s) => s.id === tr.fromScene);
      const toSc = ir.scenes.find((s) => s.id === tr.toScene);
      if (!fromSc || !toSc) continue;

      const isDipFade = tr.type === "fade" || tr.type === "dip-to-black";
      if (isDipFade && tr.toScene === scene.id && sceneLocalFrame < tr.durationFrames) {
        activeTransition = {
          transition: tr,
          progress: (sceneLocalFrame + 0.5) / tr.durationFrames,
          fromSceneId: tr.fromScene,
          toSceneId: tr.toScene,
          fromSceneFrame: Math.max(0, fromSc.durationFrames - 1),
          toSceneFrame: sceneLocalFrame
        };
        break;
      }
      if (tr.fromScene === scene.id && sceneLocalFrame >= scene.durationFrames - tr.durationFrames) {
        const into = sceneLocalFrame - (scene.durationFrames - tr.durationFrames);
        activeTransition = {
          transition: tr,
          progress: (into + 0.5) / tr.durationFrames,
          fromSceneId: tr.fromScene,
          toSceneId: tr.toScene,
          fromSceneFrame: sceneLocalFrame,
          toSceneFrame: Math.min(Math.max(0, toSc.durationFrames - 1), into)
        };
        break;
      }
    }
  }

  const objects: Record<string, EvaluatedObjectState> = {};
  for (const layer of scene.layers) {
    for (const item of layer.items) {
      const baseTransform: TransformIR =
        item.kind === "matte"
          ? item.transform
            ? {
                position: [...item.transform.position],
                rotation: [...item.transform.rotation],
                scale: [...item.transform.scale],
                visible: item.transform.visible
              }
            : { position: [0, 0, -item.depth], rotation: [0, 0, 0], scale: [1, 1, 1], visible: true }
          : {
              position: [...item.transform.position],
              rotation: [...item.transform.rotation],
              scale: [...item.transform.scale],
              visible: item.transform.visible
            };

      const itemPosterizeFps =
        item.kind === "cutout" ? (item.posterizeFps ?? scene.posterizeFps) : undefined;
      const evalFrame = quantizeFrame(sceneLocalFrame, fps, itemPosterizeFps);

      let currentPos = baseTransform.position;
      let currentRot = baseTransform.rotation;
      let currentScale = baseTransform.scale;
      let opacity = Number(item.styles["--h6-opacity"] ?? 1);
      const roughnessRaw = item.styles["--h6-roughness"];
      const metalnessRaw = item.styles["--h6-metalness"];
      const matPresetRaw = item.styles["--h6-material-preset"];
      const materialPreset =
        matPresetRaw === "glass" ||
        matPresetRaw === "holographic" ||
        matPresetRaw === "chrome" ||
        matPresetRaw === "halftone" ||
        matPresetRaw === "wireframe-glow"
          ? matPresetRaw
          : undefined;
      let emotion = item.kind === "actor" ? item.emotion ?? "neutral" : "neutral";
      let lookAtTarget = item.kind === "actor" ? item.lookAtTarget : undefined;

      // Apply deterministic baked rigid-body physics for dynamic props
      if (item.kind === "prop" && item.physics?.mode === "dynamic") {
        const track = getBakedPhysicsForProp(ir, scene, item.id);
        if (track) {
          currentPos = sampleBakedPhysics(track, evalFrame).position;
        }
      }

      const targetActions: ActionIR[] = scene.timeline.actions
        .filter((a) => a.target === item.id)
        .sort((a, b) => a.startFrame - b.startFrame || a.priority - b.priority);

      const activeActions: ActiveActionState[] = [];
      for (const act of targetActions) {
        if (evalFrame >= act.endFrame) {
          if (act.moveTo) currentPos = act.moveTo;
          if (act.rotateTo) currentRot = act.rotateTo;
          continue;
        }
        if (isFrameInRange(evalFrame, act.startFrame, act.endFrame)) {
          const span = Math.max(1, act.endFrame - act.startFrame);
          const normT = (evalFrame - act.startFrame) / span;
          const eased = easeValue(normT, act.interpolation);
          if (act.moveTo) currentPos = lerpVec3(currentPos, act.moveTo, eased);
          if (act.rotateTo) currentRot = lerpVec3(currentRot, act.rotateTo, eased);
          if (act.emotion) emotion = act.emotion;
          if (act.lookAtTarget) lookAtTarget = act.lookAtTarget;
          const weight = computeBlendWeight(
            evalFrame,
            act.startFrame,
            act.endFrame,
            act.blendInFrames,
            act.blendOutFrames
          );
          activeActions.push({
            actionId: act.id,
            clip: act.clip,
            clipTimeSeconds: frameToSeconds(evalFrame - act.startFrame, fps) * act.speed,
            loop: act.loop,
            weight,
            additive: act.additive,
            priority: act.priority,
            ...(act.emotion ? { emotion: act.emotion } : {})
          });
        }
      }

      if (keyframes.length > 0) {
        const kfPos = sampleKeyframeTrack(keyframes, item.id, "position", evalFrame);
        if (Array.isArray(kfPos)) currentPos = kfPos as Vec3;
        const kfRot = sampleKeyframeTrack(keyframes, item.id, "rotation", evalFrame);
        if (Array.isArray(kfRot)) currentRot = kfRot as Vec3;
        const kfScale = sampleKeyframeTrack(keyframes, item.id, "scale", evalFrame);
        if (Array.isArray(kfScale)) currentScale = kfScale as Vec3;
        const kfOp = sampleKeyframeTrack(keyframes, item.id, "opacity", evalFrame);
        if (typeof kfOp === "number") opacity = Math.max(0, Math.min(1, kfOp));
      }

      // Deterministic paper-boil micro-jitter for 2.5D collage cutouts
      if (item.kind === "cutout" && item.boil && item.boil > 0) {
        const filmFps = fps.num / Math.max(1, fps.den);
        const boilCadence = itemPosterizeFps ?? Math.min(8, filmFps);
        const stepBucket = Math.floor((sceneLocalFrame * boilCadence) / Math.max(1, filmFps));
        let idHash = 0;
        for (let i = 0; i < item.id.length; i++) {
          idHash = ((idHash << 5) - idHash + item.id.charCodeAt(i)) | 0;
        }
        const jitter = computePaperBoilOffset(stepBucket, ir.film.seed ^ idHash, item.boil);
        currentPos = [currentPos[0] + jitter.dx, currentPos[1] + jitter.dy, currentPos[2]];
        currentRot = [currentRot[0], currentRot[1], currentRot[2] + jitter.drz];
      }

      activeActions.sort((a, b) => a.priority - b.priority);

      objects[item.id] = {
        id: item.id,
        kind: item.kind,
        src: item.src,
        transform: {
          position: currentPos,
          rotation: currentRot,
          scale: currentScale,
          visible: baseTransform.visible
        },
        opacity,
        ...(roughnessRaw !== undefined ? { roughness: Number(roughnessRaw) } : {}),
        ...(metalnessRaw !== undefined ? { metalness: Number(metalnessRaw) } : {}),
        ...(materialPreset ? { materialPreset } : {}),
        ...(item.kind === "actor" && item.costume ? { costume: item.costume } : {}),
        ...(item.kind === "matte"
          ? {
              matteDepth: item.depth,
              matteParallax: item.parallax ?? 0.3,
              matteWidth: item.width ?? 36,
              matteHeight: item.height ?? 20
            }
          : {}),
        ...(item.kind === "cutout"
          ? {
              cutoutWidth: item.width,
              cutoutHeight: item.height,
              cutoutParallax: item.parallax ?? 0,
              cutoutShadow: item.shadow ?? true,
              ...(itemPosterizeFps !== undefined ? { posterizeFps: itemPosterizeFps } : {})
            }
          : {}),
        emotion,
        ...(lookAtTarget ? { lookAtTarget } : {}),
        actions: activeActions,
        morphWeights: getEmotionMorphs(emotion)
      };
    }
  }

  const cameraOverrides: Record<string, { focalLengthMm?: number; aperture?: number }> = {};
  const lightOverrides: Record<string, { intensity?: number }> = {};
  for (const cam of scene.cameras) {
    const fl = keyframes.length > 0 ? sampleKeyframeTrack(keyframes, cam.id, "focalLength", sceneLocalFrame) : undefined;
    const apRaw = cam.styles["--h6-aperture"];
    if ((typeof fl === "number" && fl > 0) || apRaw !== undefined) {
      cameraOverrides[cam.id] = {
        ...(typeof fl === "number" && fl > 0 ? { focalLengthMm: fl } : {}),
        ...(apRaw !== undefined ? { aperture: Number(apRaw) } : {})
      };
    }
  }
  if (keyframes.length > 0) {
    for (const light of scene.lights) {
      const inten = sampleKeyframeTrack(keyframes, light.id, "lightIntensity", sceneLocalFrame);
      if (typeof inten === "number" && inten >= 0) {
        lightOverrides[light.id] = { intensity: inten };
      }
    }
  }

  const activeDialogues = scene.timeline.dialogues.filter((d) =>
    isFrameInRange(sceneLocalFrame, d.startFrame, d.endFrame)
  );

  for (const dlg of activeDialogues) {
    const actorState = objects[dlg.actor];
    if (actorState) {
      const talkElapsed = frameToSeconds(sceneLocalFrame - dlg.startFrame, fps);
      const syllables = 0.25 + 0.55 * Math.abs(Math.sin(talkElapsed * 11.5));
      actorState.morphWeights.jawOpen = Math.max(actorState.morphWeights.jawOpen ?? 0, Number(syllables.toFixed(4)));
    }
  }

  const subtitlePos = scene.subtitles[0]?.position ?? "bottom";
  const activeSubtitles: ActiveSubtitleState[] =
    scene.subtitles.length > 0
      ? activeDialogues
          .filter((d) => d.text.length > 0)
          .map((d) => ({
            dialogueId: d.id,
            actor: d.actor,
            text: d.text,
            lang: d.lang,
            position: subtitlePos
          }))
      : [];

  const activeEffects = scene.effects.filter((ef) =>
    isFrameInRange(sceneLocalFrame, ef.startFrame, ef.endFrame)
  );

  const resolvedSceneBpm = scene.bpm ?? ir.film.bpm;

  const activeGraphics: ActiveGraphicState[] = (scene.graphics ?? [])
    .filter((g) => isFrameInRange(sceneLocalFrame, g.startFrame, g.endFrame))
    .map((g) => {
      const span = Math.max(1, g.endFrame - g.startFrame);
      const rawLocal = sceneLocalFrame - g.startFrame;
      const gPosterize = g.posterizeFps ?? scene.posterizeFps;
      const local = quantizeFrame(rawLocal, fps, gPosterize);
      const gBpm = g.bpm ?? resolvedSceneBpm;
      return {
        graphic: g,
        progress: span <= 1 ? 0 : local / (span - 1),
        elapsedSeconds: frameToSeconds(local, fps),
        durationSeconds: frameToSeconds(span, fps),
        ...(gBpm !== undefined ? { bpm: gBpm } : {})
      };
    });

  const activeVideos: ActiveVideoState[] = (scene.videos ?? [])
    .filter((v) => isFrameInRange(sceneLocalFrame, v.startFrame, v.endFrame))
    .map((v) => {
      const span = Math.max(1, v.endFrame - v.startFrame);
      const local = sceneLocalFrame - v.startFrame;
      const elapsedSeconds = frameToSeconds(local, fps);
      const mediaTimeSeconds = Math.max(0, v.trimStartSeconds + elapsedSeconds * v.playbackRate);
      return {
        video: v,
        mediaTimeSeconds,
        progress: span <= 1 ? 0 : local / (span - 1),
        elapsedSeconds,
        durationSeconds: frameToSeconds(span, fps)
      };
    });

  const fogRaw = scene.styles["--h6-fog-density"] ?? ir.film.styles?.["--h6-fog-density"];
  const fogDensity = fogRaw !== undefined ? Number(fogRaw) : undefined;

  return {
    frame,
    timeSeconds,
    sceneId: scene.id,
    sceneLocalFrame,
    sceneLocalSeconds,
    ...(resolvedSceneBpm !== undefined ? { bpm: resolvedSceneBpm } : {}),
    ...(activeShot ? { activeShot } : {}),
    ...(activeTransition ? { activeTransition } : {}),
    objects,
    cameraOverrides,
    lightOverrides,
    activeDialogues,
    activeSubtitles,
    activeEffects,
    activeGraphics,
    activeVideos,
    ...(scene.backdrop ? { backdrop: scene.backdrop } : {}),
    weather: scene.weather ?? "clear",
    colorGrade: scene.colorGrade ?? "none",
    ...(fogDensity !== undefined && Number.isFinite(fogDensity) ? { fogDensity } : {}),
    seed: ir.film.seed
  };
}

/**
 * Deterministically evaluates the complete scene state at integer frame index `n`.
 */
export function evaluateFrame(ir: SceneIR, rawFrame: number): EvaluatedFrameState {
  const frame = Math.max(0, Math.min(Math.max(0, ir.film.totalFrames - 1), Math.trunc(rawFrame)));
  const scene = findSceneForFrame(ir, frame);
  return evaluateSceneAtLocalFrame(ir, scene, frame - scene.startFrame, true);
}

export function computeFrameStateHash(state: EvaluatedFrameState): string {
  return sha256String(canonicalJsonStringify(state));
}
