import { describe, expect, it } from 'vitest';

import type { StoryDocuments } from '../../preload/index.js';

import {
  generatedImageCoverage,
  projectResourceCount,
  reconcileResourceSelection,
  selectedTakesByTarget,
  storyboardTakeForShot,
  storyHasContent,
  storyHasPlot,
  takePreviewLabel,
} from './resource-selection.js';

const project = { id: 'project_demo', root: '/movie', title: 'Demo' } as never;
const emptyStory: StoryDocuments = {
  brief: {
    description: '',
    schema_version: 0,
    title: 'Demo',
    premise: '',
    genres: [],
    audience: '',
    tone: [],
    extensions: {},
  },
  bible: {
    schema_version: 0,
    themes: [],
    world: '',
    rules: [],
    locations: [],
    visual_language: {
      style: '',
      color_palette: [],
      camera_language: '',
      lighting_language: '',
      texture: '',
    },
    extensions: {},
  },
  screenplay: {
    schema_version: 0,
    main_plot: '',
    dramatic_structure: {
      setup: '',
      inciting_incident: '',
      midpoint: '',
      climax: '',
      resolution: '',
    },
    segments: [],
    continuity_constraints: [],
    scenes: [],
    extensions: {},
  },
};

describe('desktop resource state', () => {
  it('refreshes a selected entity instead of retaining stale inspector data', () => {
    const oldShot = { id: 'shot_demo', camera: { framing: 'old' } } as never;
    const newShot = { id: 'shot_demo', camera: { framing: 'new' } } as never;
    const selection = reconcileResourceSelection(
      { kind: 'shot', item: oldShot },
      {
        project,
        story: emptyStory,
        characters: [],
        props: [],
        scenes: [],
        shots: [newShot],
        takes: [],
        evaluations: [],
        renders: [],
        revisions: [],
      },
    );
    expect(selection).toEqual({ kind: 'shot', item: newShot });
  });

  it('counts structured Source of Truth resources as well as media', () => {
    expect(storyHasContent(emptyStory)).toBe(false);
    expect(
      projectResourceCount({
        story: { ...emptyStory, bible: { ...emptyStory.bible, world: 'Ocean city' } },
        characterCount: 2,
        sceneCount: 1,
        shotCount: 3,
        takeCount: 1,
        renderCount: 0,
        evaluationCount: 0,
      }),
    ).toBe(8);
  });

  it('does not mistake a world premise for a completed plot structure', () => {
    const worldOnly = {
      ...emptyStory,
      brief: { ...emptyStory.brief, premise: 'A secret stirs beneath Mondstadt.' },
      bible: { ...emptyStory.bible, world: 'The wind carries old memories.' },
    };
    expect(storyHasContent(worldOnly)).toBe(true);
    expect(storyHasPlot(worldOnly)).toBe(false);
    expect(
      storyHasPlot({
        ...worldOnly,
        screenplay: { ...worldOnly.screenplay, main_plot: 'The cast uncovers the sealed truth.' },
      }),
    ).toBe(true);
  });

  it('uses the selected Take for a storyboard and otherwise falls back to the newest media Take', () => {
    const selectedShot = { id: 'shot_demo', selected_take: 'take_old' } as never;
    const takes = [
      {
        id: 'take_old',
        shotId: 'shot_demo',
        target: { type: 'shot', id: 'shot_demo' },
        createdAt: '2026-01-01T00:00:00.000Z',
        artifact: { mimeType: 'image/png' },
      },
      {
        id: 'take_new',
        shotId: 'shot_demo',
        target: { type: 'shot', id: 'shot_demo' },
        createdAt: '2026-01-02T00:00:00.000Z',
        artifact: { mimeType: 'image/png' },
      },
    ] as never;
    expect(storyboardTakeForShot(selectedShot, takes)?.id).toBe('take_old');
    expect(
      storyboardTakeForShot({ id: 'shot_demo', selected_take: null } as never, takes)?.id,
    ).toBe('take_new');
    expect(
      storyboardTakeForShot(selectedShot, [
        {
          id: 'take_audio',
          shotId: 'shot_demo',
          target: { type: 'shot', id: 'shot_demo' },
          createdAt: '2026-01-03T00:00:00.000Z',
          artifact: { mimeType: 'audio/wav' },
        },
      ] as never),
    ).toBeUndefined();
  });

  it('separates real scene and character lookdev coverage from storyboard coverage', () => {
    const base = {
      artifact: { mimeType: 'image/png', byteSize: 64 },
      provider: { providerId: 'harness:codex' },
    };
    const takes = [
      { ...base, target: { type: 'character', id: 'char_1' } },
      { ...base, target: { type: 'prop', id: 'prop_1' } },
      { ...base, target: { type: 'character', id: 'char_1' } },
      { ...base, target: { type: 'scene', id: 'scene_1' } },
      { ...base, target: { type: 'shot', id: 'shot_1' } },
      {
        ...base,
        target: { type: 'shot', id: 'shot_fake' },
        provider: { providerId: 'fake' },
      },
    ] as never;
    expect(generatedImageCoverage(takes, ['char_1'], ['prop_1'], ['scene_1'], ['shot_1'])).toEqual({
      sceneLookdevCount: 1,
      characterLookdevCount: 1,
      propLookdevCount: 1,
      storyboardCount: 1,
    });
    expect(
      storyboardTakeForShot(
        { id: 'shot_1', selected_take: null } as never,
        [
          {
            id: 'lookdev',
            shotId: 'shot_1',
            target: { type: 'character', id: 'char_1' },
            createdAt: '2026-01-03T00:00:00.000Z',
            artifact: { mimeType: 'image/png' },
          },
        ] as never,
      ),
    ).toBeUndefined();
  });

  it('shows one selected Take per target while preserving history', () => {
    const takes = [
      {
        id: 'take_old',
        target: { type: 'character', id: 'char_1' },
        artifact: { mimeType: 'image/png' },
        createdAt: '2026-01-01T00:00:00.000Z',
        selected: true,
      },
      {
        id: 'take_new',
        target: { type: 'character', id: 'char_1' },
        artifact: { mimeType: 'image/png' },
        createdAt: '2026-01-02T00:00:00.000Z',
        selected: false,
      },
      {
        id: 'take_other',
        target: { type: 'character', id: 'char_2' },
        artifact: { mimeType: 'image/png' },
        createdAt: '2026-01-03T00:00:00.000Z',
        selected: true,
      },
    ] as never;

    expect(
      [...selectedTakesByTarget(takes, 'character', 'image')].map(([id, take]) => [id, take.id]),
    ).toEqual([
      ['char_2', 'take_other'],
      ['char_1', 'take_old'],
    ]);
  });

  it('keeps long Take prompts compact in resource cards', () => {
    const take = {
      shotId: 'shot_demo',
      generation: {
        prompt:
          'Generate the current shot.\n\nTreat the following Movie IR as authoritative. ' +
          'x'.repeat(120),
      },
    } as never;

    expect(takePreviewLabel(take, 48)).toBe('Generate the current shot. Treat the following…');
    expect(
      takePreviewLabel({ shotId: 'shot_fallback', generation: { prompt: '   ' } } as never),
    ).toBe('shot_fallback');
  });
});
