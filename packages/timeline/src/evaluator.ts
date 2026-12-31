import {
  canonicalJsonStringify,
  frameToSeconds,
  isFrameInRange,
  sha256String,
  type ActionIR,
  type DialogueIR,
  type EffectIR,
  type SceneIR,
  type SceneNodeIR,
  type ShotIR,
  type TransformIR,
  type TransitionIR
} from "@omega/html6-ir";
import { computeBlendWeight, easeValue, lerpVec3 } from "./interpolation.js";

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
  emotion: string;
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
  activeDialogues: DialogueIR[];
  activeSubtitles: ActiveSubtitleState[];
  activeEffects: EffectIR[];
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
      let emotion = item.kind === "actor" ? item.emotion ?? "neutral" : "neutral";

      // Sort all actions for this target by startFrame then priority so past move-to actions persist deterministically
      const targetActions: ActionIR[] = scene.timeline.actions
        .filter((a) => a.target === item.id)
        .sort((a, b) => a.startFrame - b.startFrame || a.priority - b.priority);

      const activeActions: ActiveActionState[] = [];
      for (const act of targetActions) {
        if (sceneLocalFrame >= act.endFrame) {
          // Completed motion persists deterministically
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

      // Resolve non-additive clip priorities cleanly
      activeActions.sort((a, b) => a.priority - b.priority);

      objects[item.id] = {
        id: item.id,
        kind: item.kind,
        src: item.src,
        transform: {
          position: currentPos,
          rotation: currentRot,
          scale: baseTransform.scale,
          visible: baseTransform.visible
        },
        emotion,
        actions: activeActions,
        morphWeights: getEmotionMorphs(emotion)
      };
    }
  }

  // Active dialogues and subtitle bindings
  const activeDialogues = scene.timeline.dialogues.filter((d) =>
    isFrameInRange(sceneLocalFrame, d.startFrame, d.endFrame)
  );

  // Add subtle deterministic jaw open fallback when speaking (overridden by explicit visemes in renderer/actors)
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
    activeDialogues,
    activeSubtitles,
    activeEffects,
    seed: ir.film.seed
  };
}

/**
 * Deterministic SHA-256 hash of an evaluated frame state for repeatable-seek tests.
 */
export function computeFrameStateHash(state: EvaluatedFrameState): string {
  return sha256String(canonicalJsonStringify(state));
}
