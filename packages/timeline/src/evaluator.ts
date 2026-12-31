import {
  canonicalJsonStringify,
  frameToSeconds,
  isFrameInRange,
  sha256String,
  type ActionIR,
  type ColorGradePreset,
  type DialogueIR,
  type EffectIR,
  type KeyframeIR,
  type KeyframeProperty,
  type SceneIR,
  type SceneNodeIR,
  type ShotIR,
  type TransformIR,
  type TransitionIR,
  type Vec3,
  type WeatherType
} from "@omega/html6-ir";
import { computeBlendWeight, easeValue, lerp, lerpVec3 } from "./interpolation.js";

export interface ActiveActionState {
  actionId: string;
  clip: string;
  clipTimeSeconds: number;
  weight: number;
  additive: boolean;
  priority: number;
  emotion?: string;
}

export interface EvaluatedObjectState {
  id: string;
  kind: "world" | "prop" | "actor" | "matte";
  src: string;
  transform: TransformIR;
  opacity: number;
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
}

export interface ActiveSubtitleState {
  dialogueId: string;
  actor: string;
  text: string;
  lang: string;
  position: "bottom" | "top" | "cinema";
}

export interface EvaluatedFrameState {
  frame: number;
  timeSeconds: number;
  sceneId: string;
  sceneLocalFrame: number;
  sceneLocalSeconds: number;
  activeShot?: ActiveShotState;
  activeTransition?: ActiveTransitionState;
  objects: Record<string, EvaluatedObjectState>;
  cameraOverrides: Record<string, { focalLengthMm?: number }>;
  lightOverrides: Record<string, { intensity?: number }>;
  activeDialogues: DialogueIR[];
  activeSubtitles: ActiveSubtitleState[];
  activeEffects: EffectIR[];
  weather: WeatherType;
  colorGrade: ColorGradePreset;
  seed: number;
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
 * Deterministically evaluates the complete scene state at integer frame index `n`
 * using exact time `n * fps.den / fps.num` with zero dependence on prior frame history.
 */
export function evaluateFrame(ir: SceneIR, rawFrame: number): EvaluatedFrameState {
  const frame = Math.max(0, Math.min(Math.max(0, ir.film.totalFrames - 1), Math.trunc(rawFrame)));
  const fps = ir.film.fps;
  const timeSeconds = frameToSeconds(frame, fps);
  const scene = findSceneForFrame(ir, frame);
  const sceneLocalFrame = frame - scene.startFrame;
  const sceneLocalSeconds = frameToSeconds(sceneLocalFrame, fps);
  const keyframes = scene.timeline.keyframes ?? [];

  // Active shot resolved by explicit priority DESC, then later declaration wins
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

  // Transition evaluation near scene boundaries
  let activeTransition: ActiveTransitionState | undefined;
  for (const tr of ir.transitions) {
    if (tr.durationFrames <= 0) continue;
    if (tr.toScene === scene.id && sceneLocalFrame < tr.durationFrames) {
      activeTransition = {
        transition: tr,
        progress: (sceneLocalFrame + 0.5) / tr.durationFrames,
        fromSceneId: tr.fromScene,
        toSceneId: tr.toScene
      };
      break;
    }
    if (tr.fromScene === scene.id && sceneLocalFrame >= scene.durationFrames - tr.durationFrames) {
      const into = sceneLocalFrame - (scene.durationFrames - tr.durationFrames);
      activeTransition = {
        transition: tr,
        progress: (into + 0.5) / tr.durationFrames,
        fromSceneId: tr.fromScene,
        toSceneId: tr.toScene
      };
      break;
    }
  }

  // Evaluate objects (world, props, actors, mattes)
  const objects: Record<string, EvaluatedObjectState> = {};
  for (const layer of scene.layers) {
    for (const item of layer.items) {
      const baseTransform: TransformIR =
        item.kind === "matte"
          ? { position: [0, 0, -item.depth], rotation: [0, 0, 0], scale: [1, 1, 1], visible: true }
          : {
              position: [...item.transform.position],
              rotation: [...item.transform.rotation],
              scale: [...item.transform.scale],
              visible: item.transform.visible
            };

      let currentPos = baseTransform.position;
      let currentRot = baseTransform.rotation;
      let currentScale = baseTransform.scale;
      let opacity = Number(item.styles["--h6-opacity"] ?? 1);
      let emotion = item.kind === "actor" ? item.emotion ?? "neutral" : "neutral";
      let lookAtTarget = item.kind === "actor" ? item.lookAtTarget : undefined;

      // Sort all actions for this target by startFrame then priority so past move-to actions persist deterministically
      const targetActions: ActionIR[] = scene.timeline.actions
        .filter((a) => a.target === item.id)
        .sort((a, b) => a.startFrame - b.startFrame || a.priority - b.priority);

      const activeActions: ActiveActionState[] = [];
      for (const act of targetActions) {
        if (sceneLocalFrame >= act.endFrame) {
          if (act.moveTo) currentPos = act.moveTo;
          if (act.rotateTo) currentRot = act.rotateTo;
          continue;
        }
        if (isFrameInRange(sceneLocalFrame, act.startFrame, act.endFrame)) {
          const span = Math.max(1, act.endFrame - act.startFrame);
          const normT = (sceneLocalFrame - act.startFrame) / span;
          const eased = easeValue(normT, act.interpolation);
          if (act.moveTo) {
            currentPos = lerpVec3(currentPos, act.moveTo, eased);
          }
          if (act.rotateTo) {
            currentRot = lerpVec3(currentRot, act.rotateTo, eased);
          }
          if (act.emotion) {
            emotion = act.emotion;
          }
          if (act.lookAtTarget) {
            lookAtTarget = act.lookAtTarget;
          }
          const weight = computeBlendWeight(
            sceneLocalFrame,
            act.startFrame,
            act.endFrame,
            act.blendInFrames,
            act.blendOutFrames
          );
          activeActions.push({
            actionId: act.id,
            clip: act.clip,
            clipTimeSeconds: frameToSeconds(sceneLocalFrame - act.startFrame, fps) * act.speed,
            weight,
            additive: act.additive,
            priority: act.priority,
            ...(act.emotion ? { emotion: act.emotion } : {})
          });
        }
      }

      // Explicit timeline keyframes override defaults/actions (Spec §5 highest precedence)
      if (keyframes.length > 0) {
        const kfPos = sampleKeyframeTrack(keyframes, item.id, "position", sceneLocalFrame);
        if (Array.isArray(kfPos)) currentPos = kfPos as Vec3;
        const kfRot = sampleKeyframeTrack(keyframes, item.id, "rotation", sceneLocalFrame);
        if (Array.isArray(kfRot)) currentRot = kfRot as Vec3;
        const kfScale = sampleKeyframeTrack(keyframes, item.id, "scale", sceneLocalFrame);
        if (Array.isArray(kfScale)) currentScale = kfScale as Vec3;
        const kfOp = sampleKeyframeTrack(keyframes, item.id, "opacity", sceneLocalFrame);
        if (typeof kfOp === "number") opacity = Math.max(0, Math.min(1, kfOp));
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
        emotion,
        ...(lookAtTarget ? { lookAtTarget } : {}),
        actions: activeActions,
        morphWeights: getEmotionMorphs(emotion)
      };
    }
  }

  // Camera & light keyframe overrides
  const cameraOverrides: Record<string, { focalLengthMm?: number }> = {};
  const lightOverrides: Record<string, { intensity?: number }> = {};
  if (keyframes.length > 0) {
    for (const cam of scene.cameras) {
      const fl = sampleKeyframeTrack(keyframes, cam.id, "focalLength", sceneLocalFrame);
      if (typeof fl === "number" && fl > 0) {
        cameraOverrides[cam.id] = { focalLengthMm: fl };
      }
    }
    for (const light of scene.lights) {
      const inten = sampleKeyframeTrack(keyframes, light.id, "lightIntensity", sceneLocalFrame);
      if (typeof inten === "number" && inten >= 0) {
        lightOverrides[light.id] = { intensity: inten };
      }
    }
  }

  // Active dialogues and subtitle bindings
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

  return {
    frame,
    timeSeconds,
    sceneId: scene.id,
    sceneLocalFrame,
    sceneLocalSeconds,
    ...(activeShot ? { activeShot } : {}),
    ...(activeTransition ? { activeTransition } : {}),
    objects,
    cameraOverrides,
    lightOverrides,
    activeDialogues,
    activeSubtitles,
    activeEffects,
    weather: scene.weather ?? "clear",
    colorGrade: scene.colorGrade ?? "none",
    seed: ir.film.seed
  };
}

/**
 * Deterministic SHA-256 hash of an evaluated frame state for repeatable-seek tests.
 */
export function computeFrameStateHash(state: EvaluatedFrameState): string {
  return sha256String(canonicalJsonStringify(state));
}
