import type { UiLocale } from './i18n.js';

export type ProductionStageId =
  | 'world'
  | 'plot'
  | 'characters'
  | 'segments'
  | 'scene_lookdev'
  | 'prop_lookdev'
  | 'lookdev'
  | 'storyboard'
  | 'video';

export type ProductionStage = {
  id: ProductionStageId;
  name: string;
  detail: string;
  count: number;
  total?: number;
  prompt: string;
  media: 'none' | 'image' | 'video';
  batch?: 'scene_lookdev' | 'prop_lookdev' | 'character_lookdev' | 'storyboard' | 'video';
};

export type ProductionStageAction = 'regenerate_all' | 'complete_remaining';

export type ResourceSectionId =
  | 'story'
  | 'characters'
  | 'scenes'
  | 'scene_lookdev'
  | 'props'
  | 'prop_lookdev'
  | 'lookdev'
  | 'storyboard'
  | 'video'
  | 'actions';

export type ProductionFacts = {
  hasWorld: boolean;
  hasPlot: boolean;
  characterCount: number;
  propCount?: number;
  sceneCount: number;
  scriptedSceneCount: number;
  sceneLookdevCount: number;
  characterLookdevCount: number;
  propLookdevCount?: number;
  storyboardCount: number;
  shotCount: number;
  videoTakeCount: number;
  renderCount: number;
};

export function productionStageComplete(stage: ProductionStage): boolean {
  return stage.total === undefined
    ? stage.count > 0
    : stage.total > 0 && stage.count >= stage.total;
}

export function productionStagePrerequisite(
  stageId: ProductionStageId,
): ProductionStageId | undefined {
  const prerequisites: Partial<Record<ProductionStageId, ProductionStageId>> = {
    plot: 'world',
    characters: 'plot',
    segments: 'characters',
    scene_lookdev: 'segments',
    prop_lookdev: 'characters',
    lookdev: 'characters',
    storyboard: 'segments',
    video: 'storyboard',
  };
  return prerequisites[stageId];
}

export function resourceSectionForStage(stageId: ProductionStageId): ResourceSectionId {
  if (stageId === 'world' || stageId === 'plot') return 'story';
  if (stageId === 'characters') return 'characters';
  if (stageId === 'segments') return 'scenes';
  if (stageId === 'scene_lookdev') return 'scene_lookdev';
  if (stageId === 'prop_lookdev') return 'prop_lookdev';
  if (stageId === 'lookdev') return 'lookdev';
  if (stageId === 'storyboard') return 'storyboard';
  return 'video';
}

export function productionStageActionPrompt(
  stage: ProductionStage,
  action: ProductionStageAction,
  locale: UiLocale,
): string {
  if (action === 'regenerate_all') {
    return locale === 'zh-CN'
      ? `重新生成并覆盖“${stage.name}”阶段的全部资源。\n${stage.prompt}`
      : `Regenerate and overwrite every resource in the “${stage.name}” stage.\n${stage.prompt}`;
  }
  return locale === 'zh-CN'
    ? `保留“${stage.name}”阶段已有资源，只生成尚未完成的剩余资源。\n${stage.prompt}`
    : `Keep existing resources in the “${stage.name}” stage and generate only what remains.\n${stage.prompt}`;
}

export function productionStages(facts: ProductionFacts, locale: UiLocale): ProductionStage[] {
  const text = (zh: string, en: string): string => (locale === 'zh-CN' ? zh : en);
  return [
    {
      id: 'world',
      name: text('背景设定', 'World bible'),
      detail: text('世界观 · 规则 · 场景设定 · 类型标签', 'World · rules · locations · genre'),
      count: facts.hasWorld ? 1 : 0,
      prompt: text(
        '建立完整背景设定：世界观、世界规则、场景设定和类型标签。',
        'Build the complete world bible: world, rules, locations, and genre tags.',
      ),
      media: 'none',
    },
    {
      id: 'plot',
      name: text('剧情结构', 'Plot structure'),
      detail: text(
        '主线 · 分段大纲 · 伏笔 · 高潮 · 状态变化',
        'Main plot · segments · setups · climax',
      ),
      count: facts.hasPlot ? 1 : 0,
      prompt: text(
        '完善剧情结构：主线、分段大纲、伏笔回收、高潮和全部状态变化。',
        'Develop the plot structure: main plot, segment outlines, setups/payoffs, climax, and state changes.',
      ),
      media: 'none',
    },
    {
      id: 'characters',
      name: text('角色圣经', 'Character bibles'),
      detail: text('外观 · 服装 · 声线 · 核心物品', 'Look · wardrobe · voice · core props'),
      count: facts.characterCount,
      prompt: text(
        '建立全部角色圣经，细化外观、背景、服装、声线和逐段状态；仅在剧情确有跨镜头关键物品时建立核心物品设定。',
        'Build every character bible with appearance, background, wardrobe, voice, and segment states; add core prop bibles only for plot-critical recurring objects.',
      ),
      media: 'none',
    },
    {
      id: 'segments',
      name: text('分段剧本', 'Segment scripts'),
      detail: text(
        '场景 · 视角 · 角色 · 情绪 · 连续性',
        'Scene · POV · cast · emotion · continuity',
      ),
      count: facts.scriptedSceneCount,
      total: facts.sceneCount,
      prompt: text(
        '把剧情拆成可生成的分段剧本，详细写场景、视角、角色、过程、情绪和连续性。',
        'Break the plot into generation-ready segment scripts with scene, POV, cast, action, emotion, and continuity.',
      ),
      media: 'none',
    },
    {
      id: 'scene_lookdev',
      name: text('场景视觉设定', 'Scene lookdev'),
      detail: text(
        '环境全景 · 空间结构 · 道具材质 · 光线色板',
        'Environment · geography · props · light palette',
      ),
      count: facts.sceneLookdevCount,
      total: facts.sceneCount,
      prompt: text(
        '根据场景设定生成全部场景视觉设定图：环境全景、空间结构、关键道具材质、色板和光线变化。',
        'Generate environment design sheets for every scene: establishing view, spatial geography, key props and materials, palette, and lighting variations.',
      ),
      media: 'image',
      batch: 'scene_lookdev',
    },
    ...(facts.propCount && facts.propCount > 0
      ? [
          {
            id: 'prop_lookdev' as const,
            name: text('核心物品视觉设定', 'Core prop lookdev'),
            detail: text(
              '三视图 · 比例 · 材质 · 状态连续性',
              'Orthographic views · scale · materials · state continuity',
            ),
            count: facts.propLookdevCount ?? 0,
            total: facts.propCount,
            prompt: text(
              '为剧情中的核心物品生成设定图，锁定轮廓、比例、材质、标记、活动部件与跨镜头状态。',
              'Generate design sheets for core story props, locking silhouette, scale, materials, markings, moving parts, and cross-shot state.',
            ),
            media: 'image' as const,
            batch: 'prop_lookdev' as const,
          },
        ]
      : []),
    {
      id: 'lookdev',
      name: text('角色视觉设定', 'Character lookdev'),
      detail: text(
        '全身三视图 · 服装 · 表情 · 姿态',
        'Turnaround · wardrobe · expressions · poses',
      ),
      count: facts.characterLookdevCount,
      total: facts.characterCount,
      prompt: text(
        '根据角色圣经生成角色设定图：全身三视图、服装拆解、表情和姿态。',
        'Generate character design sheets from the character bibles: full-body turnaround, wardrobe breakdown, expressions, and poses.',
      ),
      media: 'image',
      batch: 'character_lookdev',
    },
    {
      id: 'storyboard',
      name: text('分镜故事板', 'Storyboards'),
      detail: text(
        '镜头 · 光线 · 构图 · 表演 · 声音',
        'Camera · light · composition · performance',
      ),
      count: facts.storyboardCount,
      total: facts.shotCount,
      prompt: text(
        '根据全部真源资源和工程视觉语言生成分镜故事板，并逐镜头检查连续性和情绪推进。',
        'Generate storyboards from all source-of-truth assets and the project visual language, then review continuity and emotional progression shot by shot.',
      ),
      media: 'image',
      batch: 'storyboard',
    },
    {
      id: 'video',
      name: text('视频成片', 'Video cuts'),
      detail: text('镜头视频 · 时间线 · 最终审查', 'Shot video · timeline · final review'),
      count: facts.videoTakeCount,
      total: facts.shotCount,
      prompt: text(
        '根据已审查的分镜生成镜头视频，保持角色、服装、空间和光线连续，最后组装成片。',
        'Generate shot videos from approved storyboards, preserve character, wardrobe, spatial and lighting continuity, then assemble the cut.',
      ),
      media: 'video',
      batch: 'video',
    },
  ];
}
