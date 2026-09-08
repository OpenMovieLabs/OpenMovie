import type {
  DoctorReport,
  EvaluationRecord,
  ProjectSummary,
  RevisionRecord,
  TakeRecord,
  TimelineRenderRecord,
} from '@openmovie/contracts';
import type { Character, Prop, Scene, Shot } from '@openmovie/movie-ir';
import type { StoryDocuments } from '../../preload/index.js';

export type ResourceSelection =
  | { kind: 'project'; item: ProjectSummary }
  | { kind: 'story'; item: StoryDocuments }
  | { kind: 'character'; item: Character }
  | { kind: 'prop'; item: Prop }
  | { kind: 'scene'; item: Scene }
  | { kind: 'shot'; item: Shot }
  | { kind: 'take'; item: TakeRecord }
  | { kind: 'evaluation'; item: EvaluationRecord }
  | { kind: 'render'; item: TimelineRenderRecord }
  | { kind: 'revision'; item: RevisionRecord }
  | { kind: 'doctor'; item: DoctorReport };

export type ProjectResources = {
  project: ProjectSummary;
  story: StoryDocuments;
  characters: Character[];
  props: Prop[];
  scenes: Scene[];
  shots: Shot[];
  takes: TakeRecord[];
  evaluations: EvaluationRecord[];
  renders: TimelineRenderRecord[];
  revisions: RevisionRecord[];
};

export function reconcileResourceSelection(
  selection: ResourceSelection | null,
  resources: ProjectResources,
): ResourceSelection {
  if (!selection || selection.kind === 'project') {
    return { kind: 'project', item: resources.project };
  }
  if (selection.kind === 'story') return { kind: 'story', item: resources.story };
  if (selection.kind === 'doctor') return selection;
  const collections = {
    character: resources.characters,
    prop: resources.props,
    scene: resources.scenes,
    shot: resources.shots,
    take: resources.takes,
    evaluation: resources.evaluations,
    render: resources.renders,
    revision: resources.revisions,
  } as const;
  const current = collections[selection.kind].find((item) => item.id === selection.item.id);
  return current
    ? ({ kind: selection.kind, item: current } as ResourceSelection)
    : { kind: 'project', item: resources.project };
}

export function storyHasContent(story: StoryDocuments | null): boolean {
  if (!story) return false;
  return Boolean(
    story.brief.premise.trim() ||
    story.brief.genres.length ||
    story.brief.audience.trim() ||
    story.brief.tone.length ||
    story.bible.themes.length ||
    story.bible.world.trim() ||
    story.bible.rules.length ||
    story.bible.locations.length ||
    story.bible.visual_language.style.trim() ||
    story.screenplay.main_plot.trim() ||
    story.screenplay.segments.length ||
    story.screenplay.continuity_constraints.length,
  );
}

export function storyHasPlot(story: StoryDocuments | null): boolean {
  if (!story) return false;
  return Boolean(
    story.screenplay.main_plot.trim() ||
    Object.values(story.screenplay.dramatic_structure).some((value) => value.trim()) ||
    story.screenplay.segments.length > 0 ||
    story.screenplay.continuity_constraints.length > 0,
  );
}

export function projectResourceCount(input: {
  story: StoryDocuments | null;
  characterCount: number;
  propCount?: number;
  sceneCount: number;
  shotCount: number;
  takeCount: number;
  renderCount: number;
  evaluationCount: number;
}): number {
  return (
    (storyHasContent(input.story) ? 1 : 0) +
    input.characterCount +
    (input.propCount ?? 0) +
    input.sceneCount +
    input.shotCount +
    input.takeCount +
    input.evaluationCount +
    input.renderCount
  );
}

export function storyboardTakeForShot(shot: Shot, takes: TakeRecord[]): TakeRecord | undefined {
  const candidates = takes
    .filter(
      (take) =>
        take.shotId === shot.id &&
        take.target.type === 'shot' &&
        take.target.id === shot.id &&
        (take.artifact.mimeType.startsWith('image/') ||
          take.artifact.mimeType.startsWith('video/')),
    )
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  return (
    candidates.find((take) => take.selected) ??
    candidates.find((take) => take.id === shot.selected_take) ??
    candidates[0]
  );
}

export function selectedTakesByTarget(
  takes: TakeRecord[],
  targetType: TakeRecord['target']['type'],
  mediaKind: 'image' | 'video',
): Map<string, TakeRecord> {
  const candidates = takes
    .filter(
      (take) =>
        take.target.type === targetType &&
        (mediaKind === 'video'
          ? take.artifact.mimeType.startsWith('video/')
          : take.artifact.mimeType.startsWith('image/')),
    )
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const selected = new Map<string, TakeRecord>();
  for (const take of candidates) {
    const current = selected.get(take.target.id);
    if (!current || take.selected) selected.set(take.target.id, take);
  }
  return selected;
}

export function generatedImageCoverage(
  takes: TakeRecord[],
  validCharacterIds: Iterable<string>,
  validPropIds: Iterable<string>,
  validSceneIds: Iterable<string>,
  validShotIds: Iterable<string>,
): {
  characterLookdevCount: number;
  propLookdevCount: number;
  sceneLookdevCount: number;
  storyboardCount: number;
} {
  const characters = new Set(validCharacterIds);
  const props = new Set(validPropIds);
  const scenes = new Set(validSceneIds);
  const shots = new Set(validShotIds);
  const realImages = takes.filter(
    (take) =>
      take.artifact.mimeType.startsWith('image/') &&
      take.artifact.byteSize > 0 &&
      take.provider.providerId !== 'fake',
  );
  return {
    sceneLookdevCount: new Set(
      realImages
        .filter((take) => take.target.type === 'scene' && scenes.has(take.target.id))
        .map((take) => take.target.id),
    ).size,
    characterLookdevCount: new Set(
      realImages
        .filter((take) => take.target.type === 'character' && characters.has(take.target.id))
        .map((take) => take.target.id),
    ).size,
    propLookdevCount: new Set(
      realImages
        .filter((take) => take.target.type === 'prop' && props.has(take.target.id))
        .map((take) => take.target.id),
    ).size,
    storyboardCount: new Set(
      realImages
        .filter((take) => take.target.type === 'shot' && shots.has(take.target.id))
        .map((take) => take.target.id),
    ).size,
  };
}

export function takePreviewLabel(take: TakeRecord, maxLength = 96): string {
  const prompt = take.generation.prompt;
  const label = typeof prompt === 'string' && prompt.trim() ? prompt : take.shotId;
  const normalized = label.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLength) return normalized;
  const excerpt = normalized.slice(0, maxLength).trimEnd();
  const lastSpace = excerpt.lastIndexOf(' ');
  const compact = lastSpace >= Math.floor(maxLength * 0.7) ? excerpt.slice(0, lastSpace) : excerpt;
  return `${compact}…`;
}
