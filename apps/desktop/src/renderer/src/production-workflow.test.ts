import { describe, expect, it } from 'vitest';

import {
  productionStageActionPrompt,
  productionStageComplete,
  productionStagePrerequisite,
  productionStages,
  resourceSectionForStage,
} from './production-workflow.js';

describe('production workflow', () => {
  it('keeps all eight stages in dependency order with the correct generation mode', () => {
    const stages = productionStages(
      {
        hasWorld: false,
        hasPlot: false,
        characterCount: 0,
        sceneCount: 0,
        scriptedSceneCount: 0,
        sceneLookdevCount: 0,
        characterLookdevCount: 0,
        storyboardCount: 0,
        shotCount: 0,
        videoTakeCount: 0,
        renderCount: 0,
      },
      'zh-CN',
    );

    expect(stages.map((stage) => stage.id)).toEqual([
      'world',
      'plot',
      'characters',
      'segments',
      'scene_lookdev',
      'lookdev',
      'storyboard',
      'video',
    ]);
    expect(stages.map((stage) => stage.media)).toEqual([
      'none',
      'none',
      'none',
      'none',
      'image',
      'image',
      'image',
      'video',
    ]);
    expect(stages.every((stage) => stage.count === 0 && stage.prompt.length > 0)).toBe(true);
  });

  it('derives completion counts from persisted resources', () => {
    const stages = productionStages(
      {
        hasWorld: true,
        hasPlot: true,
        characterCount: 2,
        propCount: 1,
        sceneCount: 4,
        scriptedSceneCount: 3,
        sceneLookdevCount: 3,
        characterLookdevCount: 2,
        propLookdevCount: 1,
        storyboardCount: 10,
        shotCount: 12,
        videoTakeCount: 10,
        renderCount: 1,
      },
      'en',
    );

    expect(Object.fromEntries(stages.map((stage) => [stage.id, stage.count]))).toEqual({
      world: 1,
      plot: 1,
      characters: 2,
      segments: 3,
      scene_lookdev: 3,
      prop_lookdev: 1,
      lookdev: 2,
      storyboard: 10,
      video: 10,
    });
    expect(stages.find((stage) => stage.id === 'lookdev')).toMatchObject({
      batch: 'character_lookdev',
      count: 2,
      total: 2,
    });
    expect(stages.find((stage) => stage.id === 'scene_lookdev')).toMatchObject({
      batch: 'scene_lookdev',
      count: 3,
      total: 4,
    });
    expect(stages.find((stage) => stage.id === 'prop_lookdev')).toMatchObject({
      batch: 'prop_lookdev',
      count: 1,
      total: 1,
    });
    expect(stages.find((stage) => stage.id === 'segments')).toMatchObject({
      count: 3,
      total: 4,
    });
    expect(stages.find((stage) => stage.id === 'storyboard')).toMatchObject({
      batch: 'storyboard',
      count: 10,
      total: 12,
    });
    expect(stages.find((stage) => stage.id === 'video')).toMatchObject({
      batch: 'video',
      count: 10,
      total: 12,
    });
  });

  it('only treats a stage as complete when its required resources exist', () => {
    expect(
      productionStageComplete({
        id: 'characters',
        name: '',
        detail: '',
        count: 1,
        prompt: '',
        media: 'none',
      }),
    ).toBe(true);
    expect(
      productionStageComplete({
        id: 'storyboard',
        name: '',
        detail: '',
        count: 3,
        total: 4,
        prompt: '',
        media: 'image',
      }),
    ).toBe(false);
    expect(
      productionStageComplete({
        id: 'lookdev',
        name: '',
        detail: '',
        count: 0,
        total: 0,
        prompt: '',
        media: 'image',
      }),
    ).toBe(false);
  });

  it('maps workflow stages to their resource section titles', () => {
    expect(resourceSectionForStage('world')).toBe('story');
    expect(resourceSectionForStage('plot')).toBe('story');
    expect(resourceSectionForStage('characters')).toBe('characters');
    expect(resourceSectionForStage('segments')).toBe('scenes');
    expect(resourceSectionForStage('scene_lookdev')).toBe('scene_lookdev');
    expect(resourceSectionForStage('lookdev')).toBe('lookdev');
    expect(resourceSectionForStage('storyboard')).toBe('storyboard');
    expect(resourceSectionForStage('video')).toBe('video');
  });

  it('declares the source-of-truth dependency for character generation', () => {
    expect(productionStagePrerequisite('world')).toBeUndefined();
    expect(productionStagePrerequisite('plot')).toBe('world');
    expect(productionStagePrerequisite('characters')).toBe('plot');
    expect(productionStagePrerequisite('lookdev')).toBe('characters');
    expect(productionStagePrerequisite('video')).toBe('storyboard');
  });

  it('builds explicit overwrite and remaining-only action prompts', () => {
    const stage = productionStages(
      {
        hasWorld: true,
        hasPlot: true,
        characterCount: 2,
        sceneCount: 3,
        scriptedSceneCount: 3,
        sceneLookdevCount: 2,
        characterLookdevCount: 1,
        storyboardCount: 0,
        shotCount: 4,
        videoTakeCount: 0,
        renderCount: 0,
      },
      'zh-CN',
    ).find((item) => item.id === 'lookdev');
    if (!stage) throw new Error('Expected lookdev stage');

    expect(productionStageActionPrompt(stage, 'regenerate_all', 'zh-CN')).toContain(
      '重新生成并覆盖',
    );
    expect(productionStageActionPrompt(stage, 'complete_remaining', 'zh-CN')).toContain(
      '只生成尚未完成的剩余资源',
    );
    expect(productionStageActionPrompt(stage, 'complete_remaining', 'zh-CN')).toContain(
      stage.prompt,
    );
  });
});
