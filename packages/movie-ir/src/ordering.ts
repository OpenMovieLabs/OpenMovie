import type { Character, Prop, Scene, Shot } from './schema.js';

export function orderCharactersByCreation(characters: Character[]): Character[] {
  return [...characters].sort(
    (left, right) =>
      (left.created_at ?? '').localeCompare(right.created_at ?? '') ||
      left.id.localeCompare(right.id),
  );
}

export function orderPropsByCreation(props: Prop[]): Prop[] {
  return [...props].sort(
    (left, right) =>
      (left.created_at ?? '').localeCompare(right.created_at ?? '') ||
      left.id.localeCompare(right.id),
  );
}

export function orderScenesByNarrative(scenes: Scene[]): Scene[] {
  return [...scenes].sort(
    (left, right) => left.order - right.order || left.id.localeCompare(right.id),
  );
}

export function orderShotsByNarrative(scenes: Scene[], shots: Shot[]): Shot[] {
  const sceneRank = new Map(
    orderScenesByNarrative(scenes).map((scene, index) => [scene.id, index]),
  );
  return [...shots].sort((left, right) => {
    const leftRank = sceneRank.get(left.scene) ?? Number.MAX_SAFE_INTEGER;
    const rightRank = sceneRank.get(right.scene) ?? Number.MAX_SAFE_INTEGER;
    if (leftRank !== rightRank) return leftRank - rightRank;
    const sceneDelta = left.scene.localeCompare(right.scene);
    if (sceneDelta !== 0) return sceneDelta;
    const shotDelta = left.order - right.order;
    return shotDelta !== 0 ? shotDelta : left.id.localeCompare(right.id);
  });
}
