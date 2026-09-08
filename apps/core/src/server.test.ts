import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import {
  PROTOCOL_VERSION,
  projectSummarySchema,
  takeRecordSchema,
  taskSchema,
  timelineRenderRecordSchema,
  type Task,
} from '@openmovie/contracts';
import { FfmpegTimelineRenderer } from '@openmovie/media-engine';
import type { TaskEngine } from '@openmovie/task-engine';

import {
  assertGenerationReadySegmentPlan,
  assertVideoGenerationRequest,
  assertPlanVisualLanguagePolicy,
  CoreServer,
  goalRequestsCharacterBibleOnly,
  goalRequestsMovieIrMutation,
  goalRequestsPlotOnly,
  goalRequestsPropBibleOnly,
  goalRequestsSegmentScriptsOnly,
  goalRequestsWorldBibleOnly,
  parseAgentPlanText,
  projectVisualLanguagePrompt,
  sceneLimitForGoal,
  selectVideoReferenceTakeIdsBySize,
  videoGenerationProfile,
} from './server.js';

let commandSequence = 0;

async function sendCore(
  server: CoreServer,
  method: string,
  params: Record<string, unknown> = {},
): Promise<unknown> {
  const response = await server.handle({ id: `test-${commandSequence++}`, method, params });
  if (!response.ok) throw Object.assign(new Error(response.error.message), response.error);
  return response.result;
}

describe('CoreServer', () => {
  it('caps narrative scenes at eight unless the user explicitly requests another count', () => {
    expect(sceneLimitForGoal('帮我制作一部完整短片')).toBe(8);
    expect(sceneLimitForGoal('把故事拆成 12 个场景')).toBe(12);
    expect(sceneLimitForGoal('Split the story into exactly 10 scenes')).toBe(10);
    expect(sceneLimitForGoal('把故事拆成 99 个场景')).toBe(24);
  });

  it('keeps questions and inspections read-only while recognizing explicit authoring requests', () => {
    expect(goalRequestsMovieIrMutation('为什么每次对话都会补充一个分镜故事板？')).toBe(false);
    expect(goalRequestsMovieIrMutation('检查一下分镜故事板是否完整，还有没有问题')).toBe(false);
    expect(goalRequestsMovieIrMutation('How should I improve the ending?')).toBe(false);
    expect(goalRequestsMovieIrMutation('检查分镜并修复发现的连续性问题')).toBe(true);
    expect(goalRequestsMovieIrMutation('把剧情拆成 8 个场景')).toBe(true);
    expect(goalRequestsMovieIrMutation('Please add a closing shot')).toBe(true);
    expect(
      goalRequestsWorldBibleOnly(
        '建立完整背景设定：世界观、世界规则、场景设定和类型标签。这个电影短片来自原神游戏，角色也都来自原神。',
      ),
    ).toBe(true);
    expect(goalRequestsWorldBibleOnly('建立背景设定并创建全部角色圣经')).toBe(false);
    expect(
      goalRequestsPlotOnly('完善剧情结构：主线、分段大纲、伏笔回收、高潮和全部状态变化。'),
    ).toBe(true);
    expect(goalRequestsCharacterBibleOnly('建立全部角色圣经，细化外观、背景和人物弧。')).toBe(true);
    expect(goalRequestsPropBibleOnly('建立核心物品设定，只保留跨镜头关键道具。')).toBe(true);
    expect(goalRequestsSegmentScriptsOnly('把剧情拆成可生成的分段剧本，详细写角色和连续性。')).toBe(
      true,
    );
  });

  it('requires one complete 15-second character-linked shot per segment scene', () => {
    const valid = parseAgentPlanText(
      JSON.stringify({
        summary: 'Create the segment',
        actions: [
          {
            type: 'scene.create',
            key: '@gate',
            title: 'City Gate',
            character_refs: ['Amber'],
          },
          {
            type: 'shot.create',
            scene_id: '@gate',
            duration_us: 15_000_000,
            character_refs: ['Amber'],
            action: 'Amber follows the false wind through the gate.',
            visual_description: 'Amber crosses the gate as windmills stop.',
            story_process: 'The clue becomes physical evidence.',
            final_prompt: 'A continuous sequence from discovery to pursuit.',
          },
        ],
      }),
    );
    if (!valid) throw new Error('Expected valid plan');
    expect(() =>
      assertGenerationReadySegmentPlan(valid, [
        { type: 'character', id: 'char_amber', name: 'Amber' },
      ]),
    ).not.toThrow();
    const mistypedReference = structuredClone(valid);
    for (const action of mistypedReference.actions) {
      if (action.type === 'scene.create' || action.type === 'shot.create') {
        action.character_refs = ['char_ambe'];
      }
      if (action.type === 'shot.create') action.dialogue_speaker_ref = 'char_ambe';
    }
    expect(() =>
      assertGenerationReadySegmentPlan(mistypedReference, [
        { type: 'character', id: 'char_amber', name: 'Amber' },
      ]),
    ).not.toThrow();
    expect(
      mistypedReference.actions.find((action) => action.type === 'shot.create')?.character_refs,
    ).toEqual(['char_amber']);
    const wrongDuration = structuredClone(valid);
    const shot = wrongDuration.actions.find((action) => action.type === 'shot.create');
    if (shot?.type === 'shot.create') shot.duration_us = 4_000_000;
    expect(() =>
      assertGenerationReadySegmentPlan(wrongDuration, [
        { type: 'character', id: 'char_amber', name: 'Amber' },
      ]),
    ).toThrow(/15000000/);

    const overloaded = structuredClone(valid);
    const overloadedShot = overloaded.actions.find((action) => action.type === 'shot.create');
    if (overloadedShot?.type === 'shot.create') {
      overloadedShot.character_refs = ['Amber', 'Kaeya', 'Lisa', 'Jean'];
    }
    expect(() =>
      assertGenerationReadySegmentPlan(overloaded, [
        { type: 'character', id: 'char_amber', name: 'Amber' },
        { type: 'character', id: 'char_kaeya', name: 'Kaeya' },
        { type: 'character', id: 'char_lisa', name: 'Lisa' },
        { type: 'character', id: 'char_jean', name: 'Jean' },
      ]),
    ).toThrow(/Segment shot 1.*contains 4 named foreground characters.*at most three/);

    const missingSpeaker = structuredClone(valid);
    const speakingShot = missingSpeaker.actions.find((action) => action.type === 'shot.create');
    if (speakingShot?.type === 'shot.create') {
      speakingShot.character_refs = ['Amber', 'Kaeya', 'Lisa'];
      speakingShot.dialogue_lines = [
        {
          speaker_ref: 'Jean',
          text: '现在行动。',
          start_seconds: 2,
          end_seconds: 3,
          voice_description: 'calm and decisive',
        },
      ];
    }
    expect(() =>
      assertGenerationReadySegmentPlan(missingSpeaker, [
        { type: 'character', id: 'char_amber', name: 'Amber' },
        { type: 'character', id: 'char_kaeya', name: 'Kaeya' },
        { type: 'character', id: 'char_lisa', name: 'Lisa' },
        { type: 'character', id: 'char_jean', name: 'Jean' },
      ]),
    ).not.toThrow();
    expect(
      missingSpeaker.actions.find((action) => action.type === 'shot.create')?.character_refs,
    ).toEqual(['char_jean', 'char_amber', 'char_kaeya']);
  });

  it('keeps up to nine ordered image references for the video request', () => {
    const references = Array.from({ length: 8 }, (_, index) => ({
      id: `take-${index}`,
      mimeType: 'image/png',
      byteSize: 2_700_000,
    }));
    expect(selectVideoReferenceTakeIdsBySize(references)).toEqual(
      references.map((reference) => reference.id),
    );
    expect(
      selectVideoReferenceTakeIdsBySize([
        { id: 'oversized', mimeType: 'image/png', byteSize: 5 * 1024 * 1024 + 1 },
        { id: 'storyboard', mimeType: 'image/png', byteSize: 2_500_000 },
        { id: 'unsupported', mimeType: 'image/gif', byteSize: 1_000 },
        { id: 'unsafe-local-source', mimeType: 'image/png', byteSize: 25 * 1024 * 1024 + 1 },
      ]),
    ).toEqual(['oversized', 'storyboard']);
  });

  it('requires explicit reference roles and rejects workflow prose before a video provider call', () => {
    const valid = [
      'detailed_description:',
      'STYLE: project style',
      'ACTION: one action',
      'CAMERA: static',
      'DIALOGUE: none',
      'FORBIDDEN: duplicate people',
    ].join('\n');
    expect(() =>
      assertVideoGenerationRequest(`<Picture 1> defines <Subject 1>\n${valid}`, [
        { type: 'character', id: 'char_1' },
      ]),
    ).not.toThrow();
    expect(() =>
      assertVideoGenerationRequest(`<Picture 1>\n${valid}`, [{ type: 'shot', id: 'shot_1' }]),
    ).toThrow(/storyboard sheet/);
    expect(() =>
      assertVideoGenerationRequest(`<Picture 1> is the current storyboard sheet\n${valid}`, [
        { type: 'shot', id: 'shot_1' },
      ]),
    ).not.toThrow();
    expect(() => assertVideoGenerationRequest(`${valid}\n${'x'.repeat(28_000)}`, [])).toThrow(
      /exceeds/,
    );
    expect(() => assertVideoGenerationRequest(`${valid}\n重新生成并覆盖视频成片`, [])).toThrow(
      /workflow command/,
    );
  });

  it('maps the project generation strategy to an explicit VGenV quality profile', () => {
    expect(videoGenerationProfile('fast')).toEqual({
      tier: 'fast',
      resolution: '480p',
      promptOptimization: 'raw',
    });
    expect(videoGenerationProfile('balanced')).toEqual({
      tier: 'standard',
      resolution: '768p',
      promptOptimization: 'raw',
    });
    expect(videoGenerationProfile('quality')).toEqual({
      tier: 'quality',
      resolution: '768p',
      promptOptimization: 'raw',
    });
  });

  it('never substitutes a house style when the project visual language is incomplete', () => {
    const prompt = projectVisualLanguagePrompt({
      style: '',
      color_palette: [],
      camera_language: '',
      lighting_language: '',
      texture: '',
    });

    expect(prompt).toContain('AUTHORITATIVE PROJECT VISUAL LANGUAGE: INCOMPLETE');
    expect(prompt).toContain('Do not infer, substitute, or apply a default visual style');
    expect(prompt).not.toContain('cinematic photorealism');
    expect(prompt).not.toContain('live-action shot');
  });

  it('requires visual language on initial world design and protects it afterward', () => {
    const blank = {
      style: '',
      color_palette: [],
      camera_language: '',
      lighting_language: '',
      texture: '',
    };
    const established = {
      style: 'Layered cut-paper animation',
      color_palette: ['storm blue', 'signal yellow'],
      camera_language: 'Locked tableaux',
      lighting_language: 'Graphic lightning accents',
      texture: 'Visible paper fibers',
    };
    expect(() =>
      assertPlanVisualLanguagePolicy(
        {
          summary: 'Establish the world',
          actions: [{ type: 'story.update', world: 'A flooded city' }],
        },
        '创建世界观',
        blank,
      ),
    ).toThrow(/initial world design must include a complete visual_language/);
    expect(() =>
      assertPlanVisualLanguagePolicy(
        {
          summary: 'Add a story beat',
          actions: [
            {
              type: 'story.update',
              main_plot: 'The courier reaches the tower.',
              visual_language: { ...established, style: 'A different style' },
            },
          ],
        },
        '补充剧情转折',
        established,
      ),
    ).toThrow(/without an explicit style-change request/);
    expect(() =>
      assertPlanVisualLanguagePolicy(
        {
          summary: 'Change the visual style',
          actions: [
            {
              type: 'story.update',
              visual_language: { ...established, style: 'Graphic 2D animation' },
            },
          ],
        },
        '把画面风格改成二次元动画',
        established,
      ),
    ).not.toThrow();
  });

  it('normalizes legacy harness actions and rejects malformed structured plans', () => {
    expect(
      parseAgentPlanText(
        '{"summary":"Add a shot","actions":[{"action":"shot.create","scene_id":"@last_scene","duration_seconds":4,"shot_size":"wide","camera_movement":"push in"}]}',
      ),
    ).toMatchObject({
      actions: [
        {
          type: 'shot.create',
          duration_us: 4_000_000,
          framing: 'wide',
          movement: 'push in',
        },
      ],
    });
    expect(() =>
      parseAgentPlanText('{"summary":"Broken","actions":[{"type":"character.create"}]}'),
    ).toThrow(/invalid OpenMovie plan.*name/i);
    expect(parseAgentPlanText('A normal conversational answer.')).toBeNull();
    expect(
      parseAgentPlanText(
        '{"summary":"I will inspect the project","actions":[]}\n\n{"summary":"Created the scene","actions":[{"type":"scene.create","title":"Harbor","story_goal":"Reveal the storm"}]}',
      ),
    ).toMatchObject({
      summary: 'Created the scene',
      actions: [{ type: 'scene.create', title: 'Harbor' }],
    });
  });

  it('initializes a compatible client', async () => {
    const response = await new CoreServer().handle({
      id: 'init-1',
      method: 'initialize',
      params: {
        protocolVersion: PROTOCOL_VERSION,
        client: { name: 'test', version: '0.0.0', platform: 'linux' },
      },
    });

    expect(response.ok).toBe(true);
  });

  it('returns typed failures for invalid commands', async () => {
    const response = await new CoreServer().handle({ id: 'bad', method: 'unknown' });
    expect(response).toMatchObject({ ok: false, error: { code: 'INVALID_COMMAND' } });
  });

  it('separates conversation turns from media tools and persists untargeted media as a Take', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-core-conversation-'));
    const server = new CoreServer();
    const codex = (
      server as unknown as {
        codex: { runTurn: (input: Record<string, unknown>) => Promise<Record<string, unknown>> };
      }
    ).codex;
    const runCodexTurn = vi.spyOn(codex, 'runTurn').mockResolvedValue({
      threadId: 'thread_world',
      turnId: 'turn_world',
      status: 'completed',
      text: JSON.stringify({
        summary: '已建立精简背景设定',
        actions: [
          {
            type: 'story.update',
            genres: ['fantasy'],
            world: 'A compact elemental fantasy world.',
            rules: ['Seven elements shape the environment.'],
            locations: [
              {
                id: 'loc_wind_city',
                name: 'Wind City',
                description: 'A city organized around wind and song.',
              },
            ],
            visual_language: {
              style: 'Stylized fantasy animation',
              color_palette: ['sky blue', 'warm stone'],
              camera_language: 'Clear establishing compositions',
              lighting_language: 'Soft daylight with elemental accents',
              texture: 'Painterly backgrounds and clean character shapes',
            },
          },
        ],
      }),
    });
    try {
      await sendCore(server, 'project.create', {
        path: join(parent, 'movie'),
        title: 'Conversation Movie',
        description: '原神蒙德冒险，主角安柏，温暖二次元风格。',
      });

      const worldBible = taskSchema.parse(
        await sendCore(server, 'task.create', {
          goal: '建立完整背景设定：世界观、世界规则、场景设定和类型标签。这个电影短片来自原神游戏，角色也都来自原神。',
          plannerProviderId: 'harness:codex',
          plannerModel: 'codex-local',
          requiresApproval: false,
          mediaKind: 'none',
          mediaProviderId: 'fake',
          mediaModel: 'fake-image-v1',
        }),
      );
      expect(worldBible.steps.map((step) => step.kind)).toEqual([
        'text.generate',
        'proposal.create_from_plan',
      ]);
      expect(worldBible.steps[1]?.title).toBe('Validate and apply the bounded world-bible plan');
      expect(
        taskSchema.parse(await sendCore(server, 'task.run', { taskId: worldBible.id })).status,
      ).toBe('succeeded');
      expect(runCodexTurn).toHaveBeenCalledTimes(1);
      const worldBibleCall = runCodexTurn.mock.calls[0]?.[0];
      expect(worldBibleCall?.model).toBe('gpt-5.6-luna');
      expect(worldBibleCall?.text).toContain('Conversation Movie');
      expect(worldBibleCall?.text).toContain('原神蒙德冒险，主角安柏，温暖二次元风格。');
      expect(worldBibleCall?.text).toContain('foundational creative reference');
      expect(worldBibleCall?.effort).toBe('none');
      expect(worldBibleCall?.timeoutMs).toBe(300_000);
      expect(worldBibleCall?.dynamicTools).toBeUndefined();
      expect(JSON.stringify(worldBibleCall?.outputSchema)).toContain('locations');
      expect(JSON.stringify(worldBibleCall?.outputSchema)).not.toContain('shot.create');
      expect(JSON.stringify(worldBibleCall?.outputSchema)).not.toContain('shot_id');
      expect(await sendCore(server, 'story.get')).toMatchObject({
        brief: { description: '原神蒙德冒险，主角安柏，温暖二次元风格。' },
        bible: {
          world: 'A compact elemental fantasy world.',
          locations: [{ id: 'loc_wind_city', name: 'Wind City' }],
        },
      });

      const currentRevisionId = projectSummarySchema.parse(
        await sendCore(server, 'project.get_summary'),
      ).currentRevisionId;
      if (!currentRevisionId) throw new Error('Expected a current Revision');
      const taskEngine = (server as unknown as { tasks: TaskEngine }).tasks;
      const legacyWorldBible = taskEngine.create(
        '建立完整背景设定：世界观、世界规则、场景设定和类型标签。这个电影短片来自原神游戏，角色也都来自原神。',
        [
          {
            kind: 'text.generate',
            title: 'Reply to the user',
            input: { providerId: 'harness:codex', model: 'codex-local' },
          },
          {
            kind: 'creative.review_plan',
            title: 'Review and repair creative continuity',
            input: { providerId: 'harness:codex', model: 'codex-local' },
          },
          {
            kind: 'proposal.create_from_plan',
            title: 'Apply reviewed Movie IR actions',
            input: { baseRevisionId: currentRevisionId, autoApply: true },
          },
        ],
      );
      taskEngine.cancel(legacyWorldBible.id);
      const migratedRetry = taskSchema.parse(
        await sendCore(server, 'task.run', { taskId: legacyWorldBible.id }),
      );
      expect(migratedRetry.status).toBe('succeeded');
      expect(migratedRetry.steps.map((step) => step.kind)).toEqual([
        'text.generate',
        'proposal.create_from_plan',
      ]);
      expect(runCodexTurn).toHaveBeenCalledTimes(2);
      expect(runCodexTurn.mock.calls[1]?.[0]).toMatchObject({
        model: 'gpt-5.6-luna',
        effort: 'none',
        timeoutMs: 300_000,
      });

      const conversation = taskSchema.parse(
        await sendCore(server, 'task.create', {
          goal: 'Tell me what this workspace can do',
          plannerProviderId: 'fake',
          plannerModel: 'fake-text-v1',
          requiresApproval: false,
          mediaKind: 'none',
          mediaProviderId: 'fake',
          mediaModel: 'fake-image-v1',
        }),
      );
      expect(conversation.steps.map((step) => step.kind)).toEqual(['text.generate']);
      const answered = taskSchema.parse(
        await sendCore(server, 'task.run', { taskId: conversation.id }),
      );
      expect(answered.status).toBe('succeeded');
      expect((answered.steps[0]?.output as { text?: string }).text).toContain('Fake response:');
      expect(await sendCore(server, 'movie.entity_list', { kind: 'shot' })).toEqual([]);

      const image = taskSchema.parse(
        await sendCore(server, 'task.create', {
          goal: 'A lighthouse in a midnight storm',
          plannerProviderId: 'fake',
          plannerModel: 'fake-text-v1',
          requiresApproval: false,
          mediaKind: 'image',
          mediaProviderId: 'fake',
          mediaModel: 'fake-image-v1',
        }),
      );
      expect(image.steps.map((step) => step.kind)).toEqual(['image.generate']);
      const generated = taskSchema.parse(await sendCore(server, 'task.run', { taskId: image.id }));
      expect(generated.status).toBe('succeeded');
      const shots = (await sendCore(server, 'movie.entity_list', { kind: 'shot' })) as Array<{
        id: string;
      }>;
      expect(shots).toHaveLength(1);
      expect(
        takeRecordSchema
          .array()
          .parse(await sendCore(server, 'take.list', { shotId: shots[0]?.id })),
      ).toHaveLength(1);
    } finally {
      await server.close();
    }
  });

  it('replans an overloaded segment-script result on direct retry', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-core-segment-retry-'));
    const server = new CoreServer();
    const codex = (
      server as unknown as {
        codex: { runTurn: (input: Record<string, unknown>) => Promise<Record<string, unknown>> };
      }
    ).codex;
    const segmentPlan = (cast: string[]) =>
      JSON.stringify({
        summary: 'Build a generation-ready ensemble sequence',
        actions: [
          {
            type: 'scene.create',
            key: '@ensemble_gate',
            title: 'Ensemble Gate',
            story_goal: 'The team crosses the gate.',
            character_refs: cast.slice(0, 3),
          },
          {
            type: 'shot.create',
            scene_id: '@ensemble_gate',
            duration_us: 15_000_000,
            character_refs: cast,
            framing: 'medium wide',
            movement: 'slow lateral track',
            point_of_view: 'objective ensemble view',
            lens: '35mm',
            camera_angle: 'eye level',
            visual_description: 'The visible foreground team crosses the gate in one direction.',
            action: 'The team crosses before the gate closes.',
            lighting: 'Cool dawn with warm gate lamps',
            composition: 'Foreground cast on the movement axis',
            audio_description: 'Footsteps, gate chain, restrained breathing',
            performance_emotion: 'urgent cooperation',
            emotion_start: 'uncertain',
            emotion_end: 'committed',
            story_process: 'The group turns hesitation into coordinated movement.',
            final_prompt: 'One continuous 15-second passage focused on the listed foreground cast.',
            continuity_notes: ['Everyone exits frame right.'],
          },
        ],
      });
    const runCodexTurn = vi
      .spyOn(codex, 'runTurn')
      .mockResolvedValueOnce({
        threadId: 'thread_overloaded',
        turnId: 'turn_overloaded',
        status: 'completed',
        text: segmentPlan(['Amber', 'Kaeya', 'Lisa', 'Jean']),
      })
      .mockResolvedValueOnce({
        threadId: 'thread_repaired',
        turnId: 'turn_repaired',
        status: 'completed',
        text: segmentPlan(['Amber', 'Kaeya', 'Lisa']),
      });
    try {
      let revisionId = projectSummarySchema.parse(
        await sendCore(server, 'project.create', {
          path: join(parent, 'movie'),
          title: 'Segment Retry',
        }),
      ).currentRevisionId;
      for (const name of ['Amber', 'Kaeya', 'Lisa', 'Jean']) {
        const created = (await sendCore(server, 'movie.character_create', {
          name,
          expectedRevisionId: revisionId,
          authorId: 'test',
        })) as { revision: { id: string } };
        revisionId = created.revision.id;
      }

      const task = taskSchema.parse(
        await sendCore(server, 'task.create', {
          goal: '把剧情拆成可生成的分段剧本，详细写场景、角色、过程和连续性。',
          plannerProviderId: 'harness:codex',
          plannerModel: 'codex-local',
          requiresApproval: false,
          mediaKind: 'none',
          mediaProviderId: 'fake',
          mediaModel: 'fake-image-v1',
        }),
      );
      const failed = taskSchema.parse(await sendCore(server, 'task.run', { taskId: task.id }));
      expect(failed.status).toBe('failed');
      expect(failed.error).toMatch(/contains 4 named foreground characters/);

      const retried = taskSchema.parse(await sendCore(server, 'task.run', { taskId: task.id }));
      expect(retried.status).toBe('succeeded');
      expect(retried.steps[0]?.title).toBe('Regenerate the bounded segment-script plan');
      expect(runCodexTurn).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(runCodexTurn.mock.calls[1]?.[0].outputSchema)).toContain(
        '"character_refs":{"type":["array","null"],"items":{"type":"string"},"maxItems":3}',
      );
      expect(String(runCodexTurn.mock.calls[1]?.[0].text)).toContain(
        'never copy the full project or scene cast',
      );
      expect(await sendCore(server, 'movie.entity_list', { kind: 'shot' })).toHaveLength(1);
    } finally {
      await server.close();
    }
  });

  it('generates a real image Take through the Codex subscription harness', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-core-codex-image-'));
    const server = new CoreServer();
    const codex = (
      server as unknown as {
        codex: {
          generateImage: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
        };
      }
    ).codex;
    const generateImage = vi.spyOn(codex, 'generateImage').mockResolvedValue({
      bytes: Uint8Array.from(
        Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          'base64',
        ),
      ),
      mimeType: 'image/png',
      model: 'gpt-image-2',
      revisedPrompt: 'A cinematic lighthouse',
      requestHash: 'codex-image-request',
    });
    try {
      await sendCore(server, 'project.create', {
        path: join(parent, 'movie'),
        title: 'Codex Image Movie',
      });
      const task = taskSchema.parse(
        await sendCore(server, 'task.create', {
          goal: 'A lighthouse in a midnight storm',
          plannerProviderId: 'harness:codex',
          plannerModel: 'codex-local',
          requiresApproval: false,
          mediaKind: 'image',
          mediaProviderId: 'harness:codex',
          mediaModel: 'gpt-image-2',
          mediaConcurrency: 7,
        }),
      );
      expect(task.requiresApproval).toBe(false);
      expect(task.steps[0]?.input.userAuthorized).toBe(true);
      expect(task.steps[0]?.input.concurrency).toBe(7);
      const completed = taskSchema.parse(await sendCore(server, 'task.run', { taskId: task.id }));
      expect(completed.status).toBe('succeeded');
      expect(generateImage).toHaveBeenCalledWith(
        expect.objectContaining({
          prompt: expect.stringContaining('A lighthouse in a midnight storm') as string,
          width: 1024,
          height: 1024,
          timeoutMs: 0,
          inactivityTimeoutMs: 300_000,
        }),
      );
      const shots = (await sendCore(server, 'movie.entity_list', { kind: 'shot' })) as Array<{
        id: string;
      }>;
      const takes = takeRecordSchema
        .array()
        .parse(await sendCore(server, 'take.list', { shotId: shots[0]?.id }));
      expect(takes).toHaveLength(1);
      expect(takes[0]?.provider).toEqual({
        providerId: 'harness:codex',
        model: 'gpt-image-2',
      });
      expect(takes[0]?.artifact.mimeType).toBe('image/png');
    } finally {
      await server.close();
    }
  });

  it('expands character lookdev and storyboards into resumable targeted image batches', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-core-image-batch-'));
    const server = new CoreServer();
    const codex = (
      server as unknown as {
        codex: {
          generateImage: (input: Record<string, unknown>) => Promise<Record<string, unknown>>;
        };
      }
    ).codex;
    let request = 0;
    let activeImageRequests = 0;
    let maximumActiveImageRequests = 0;
    let releaseImagePair: (() => void) | undefined;
    const generateImage = vi.spyOn(codex, 'generateImage').mockImplementation(async () => {
      const requestId = request++;
      activeImageRequests += 1;
      maximumActiveImageRequests = Math.max(maximumActiveImageRequests, activeImageRequests);
      // Synchronize the two character and two storyboard requests explicitly;
      // a 5ms sleep races disk preparation when the full suite runs in parallel.
      if (requestId === 1 || requestId === 3) {
        await new Promise<void>((resolve) => {
          releaseImagePair = resolve;
        });
      } else if (requestId === 2 || requestId === 4) {
        releaseImagePair?.();
      }
      activeImageRequests -= 1;
      return {
        bytes: Uint8Array.from([
          ...Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
            'base64',
          ),
          requestId,
        ]),
        mimeType: 'image/png',
        model: 'gpt-image-2',
        revisedPrompt: 'Batch fixture',
        requestHash: `batch-request-${requestId}`,
      };
    });
    try {
      let revisionId = projectSummarySchema.parse(
        await sendCore(server, 'project.create', {
          path: join(parent, 'movie'),
          title: 'Batch Movie',
        }),
      ).currentRevisionId;
      if (!revisionId) throw new Error('Expected initial Revision');
      const styledStory = (await sendCore(server, 'story.update', {
        premise: 'Two couriers cross a flooded harbor.',
        themes: ['trust'],
        world: 'A harbor city built above floodwater.',
        rules: ['Water reflections remain directionally consistent.'],
        visualLanguage: {
          style: 'Graphic 2D animation with simplified angular forms',
          color_palette: ['deep navy', 'signal yellow', 'rain silver'],
          camera_language: 'Measured lateral compositions and restrained push-ins',
          lighting_language: 'Flat storm ambience separated by sharp lightning accents',
          texture: 'Visible ink contours and layered painted backgrounds',
        },
        expectedRevisionId: revisionId,
        authorId: 'test',
      })) as { revision: { id: string } };
      revisionId = styledStory.revision.id;
      const characterIds: string[] = [];
      for (const name of ['Mara', 'Ivo']) {
        const created = (await sendCore(server, 'movie.character_create', {
          name,
          appearance: `${name} canonical appearance`,
          expectedRevisionId: revisionId,
          authorId: 'test',
        })) as { entity: { id: string }; revision: { id: string } };
        characterIds.push(created.entity.id);
        revisionId = created.revision.id;
      }
      const scene = (await sendCore(server, 'movie.scene_create', {
        title: 'Harbor',
        storyGoal: 'Cross the flooded harbor',
        expectedRevisionId: revisionId,
        authorId: 'test',
      })) as { entity: { id: string }; revision: { id: string } };
      revisionId = scene.revision.id;
      const shotIds: string[] = [];
      for (const framing of ['wide', 'close-up']) {
        const created = (await sendCore(server, 'movie.shot_create', {
          sceneId: scene.entity.id,
          durationUs: 2_000_000,
          framing,
          expectedRevisionId: revisionId,
          authorId: 'test',
        })) as { entity: { id: string }; revision: { id: string } };
        shotIds.push(created.entity.id);
        revisionId = created.revision.id;
      }

      const createBatch = async (
        mediaBatchKind: 'scene_lookdev' | 'character_lookdev' | 'storyboard',
      ): Promise<Task> =>
        taskSchema.parse(
          await sendCore(server, 'task.create', {
            goal: `Generate the complete ${mediaBatchKind} batch`,
            plannerProviderId: 'harness:codex',
            plannerModel: 'codex-local',
            requiresApproval: false,
            mediaKind: 'image',
            mediaBatchKind,
            mediaProviderId: 'harness:codex',
            mediaModel: 'gpt-image-2',
          }),
        );

      const sceneLookdev = await createBatch('scene_lookdev');
      expect(sceneLookdev.steps).toHaveLength(1);
      expect(sceneLookdev.steps[0]?.title).toBe(`Generate scene lookdev 1/1: Harbor`);
      expect(sceneLookdev.steps[0]?.input).toMatchObject({
        width: 1536,
        height: 1024,
        targetType: 'scene',
        targetId: scene.entity.id,
      });
      expect(String(sceneLookdev.steps[0]?.input.prompt)).toContain(
        'professional ENVIRONMENT DESIGN SHEET',
      );
      expect(String(sceneLookdev.steps[0]?.input.prompt)).toContain(
        'STYLE: Graphic 2D animation with simplified angular forms',
      );
      expect(
        taskSchema.parse(await sendCore(server, 'task.run', { taskId: sceneLookdev.id })).status,
      ).toBe('succeeded');

      const lookdev = await createBatch('character_lookdev');
      expect(lookdev.steps).toHaveLength(2);
      expect(lookdev.steps.map((step) => step.title)).toEqual([
        expect.stringContaining('Mara'),
        expect.stringContaining('Ivo'),
      ]);
      expect(lookdev.requiresApproval).toBe(false);
      expect(
        taskSchema.parse(await sendCore(server, 'task.run', { taskId: lookdev.id })).status,
      ).toBe('succeeded');

      const storyboard = await createBatch('storyboard');
      expect(storyboard.steps).toHaveLength(2);
      expect(storyboard.steps.map((step) => step.title)).toEqual([
        `Generate storyboard 1/2: ${shotIds[0]}`,
        `Generate storyboard 2/2: ${shotIds[1]}`,
      ]);
      expect(storyboard.steps[0]?.input).toMatchObject({
        width: 1536,
        height: 1024,
        storyboardSheetPromptVersion: 3,
        concurrency: 3,
        targetType: 'shot',
        targetId: shotIds[0],
      });
      expect(storyboard.steps.every((step) => step.input.concurrency === 3)).toBe(true);
      const storyboardPrompt = String(storyboard.steps[0]?.input.prompt);
      expect(storyboardPrompt).toContain('[DELIVERABLE — NON-NEGOTIABLE]');
      expect(storyboardPrompt).toContain('LANDSCAPE SHORT-FILM STORYBOARD SHEET');
      expect(storyboardPrompt).toContain('covers exactly 15 seconds');
      expect(storyboardPrompt).toContain('0.0s–15.0s');
      expect(storyboardPrompt).toContain('"storyboard_board_duration_seconds":15');
      expect(storyboardPrompt).not.toContain('30.0s');
      expect(storyboardPrompt).toContain('FOUR sequential story modules');
      expect(storyboardPrompt).toContain('EIGHT distinct shot-frame images');
      expect(storyboardPrompt).toContain('[BEAT 01 — SETUP — 0.0s–4.0s]');
      expect(storyboardPrompt).toContain('[BEAT 02 — DEVELOPMENT — 4.0s–8.0s]');
      expect(storyboardPrompt).toContain('[BEAT 03 — TURN — 8.0s–12.0s]');
      expect(storyboardPrompt).toContain('[BEAT 04 — OUTCOME — 12.0s–15.0s]');
      expect(storyboardPrompt).toContain('START FRAME');
      expect(storyboardPrompt).toContain('END FRAME');
      expect(storyboardPrompt).toContain('CAMERA, MOVEMENT, ACTION, and SOUND');
      expect(storyboardPrompt).toContain('repeated or near-duplicate frames');
      expect(storyboardPrompt).not.toContain('photorealistic');
      expect(storyboardPrompt).toContain('[VISUAL LANGUAGE AND CONTINUITY LOCK]');
      expect(String(storyboard.steps[1]?.input.prompt)).toContain('BOARD-TO-BOARD HANDOFF');
      expect(storyboardPrompt).toContain('authoritative source of truth');
      expect(storyboardPrompt).toContain(`"target_shot":{"schema_version":0,"id":"${shotIds[0]}`);
      expect(storyboardPrompt).not.toContain(`"id":"${characterIds[1]}"`);
      expect(storyboard.requiresApproval).toBe(false);
      maximumActiveImageRequests = 0;
      expect(
        taskSchema.parse(await sendCore(server, 'task.run', { taskId: storyboard.id })).status,
      ).toBe('succeeded');
      expect(maximumActiveImageRequests).toBe(2);
      expect(generateImage).toHaveBeenCalledTimes(5);
      expect(generateImage.mock.calls[4]?.[0]).toMatchObject({
        referenceImagePaths: [expect.stringContaining('/.openmovie/objects/sha256/')],
      });
      expect(generateImage.mock.calls[3]?.[0]).toMatchObject({
        referenceImagePaths: [expect.stringContaining('/.openmovie/objects/sha256/')],
      });

      const takes = (
        await Promise.all(shotIds.map((shotId) => sendCore(server, 'take.list', { shotId })))
      )
        .flat()
        .map((take) => takeRecordSchema.parse(take));
      expect(
        takes.filter((take) => take.target.type === 'scene').map((take) => take.target.id),
      ).toEqual([scene.entity.id]);
      expect(
        takes
          .filter((take) => take.target.type === 'character')
          .map((take) => take.target.id)
          .sort(),
      ).toEqual([...characterIds].sort());
      expect(
        takes
          .filter((take) => take.target.type === 'shot')
          .map((take) => take.target.id)
          .sort(),
      ).toEqual([...shotIds].sort());
      expect(
        takes
          .filter((take) => take.target.type === 'shot')
          .every((take) => take.generation.storyboardSheetPromptVersion === 3),
      ).toBe(true);
      expect(await sendCore(server, 'movie.entity_list', { kind: 'shot' })).toHaveLength(2);

      const firstStoryboardTake = takes.find(
        (take) => take.target.type === 'shot' && take.target.id === shotIds[0],
      );
      if (!firstStoryboardTake) throw new Error('Expected the first storyboard Take');
      const selected = (await sendCore(server, 'take.select', {
        takeId: firstStoryboardTake.id,
        expectedRevisionId: revisionId,
        authorId: 'test',
      })) as { revisionId: string };
      revisionId = selected.revisionId;

      const resumedStoryboard = await createBatch('storyboard');
      expect(resumedStoryboard.steps).toHaveLength(0);
      const resumedSceneLookdev = await createBatch('scene_lookdev');
      expect(resumedSceneLookdev.steps).toHaveLength(0);
      const resumedLookdev = await createBatch('character_lookdev');
      expect(resumedLookdev.steps).toHaveLength(0);

      const overwriteStoryboard = taskSchema.parse(
        await sendCore(server, 'task.create', {
          goal: '请重试生成并覆盖当前分镜',
          plannerProviderId: 'harness:codex',
          plannerModel: 'codex-local',
          requiresApproval: false,
          targetShotId: shotIds[1],
          mediaKind: 'image',
          mediaBatchKind: 'storyboard',
          mediaProviderId: 'harness:codex',
          mediaModel: 'gpt-image-2',
        }),
      );
      expect(overwriteStoryboard.steps).toHaveLength(1);
      expect(overwriteStoryboard.steps[0]?.title).toBe(`Generate storyboard 2/2: ${shotIds[1]}`);
      expect(overwriteStoryboard.steps[0]?.input).toMatchObject({
        targetType: 'shot',
        targetId: shotIds[1],
      });
      expect(
        taskSchema.parse(await sendCore(server, 'task.run', { taskId: overwriteStoryboard.id }))
          .status,
      ).toBe('succeeded');
      expect(generateImage).toHaveBeenCalledTimes(6);

      const overwriteChain = taskSchema.parse(
        await sendCore(server, 'task.create', {
          goal: '请重新生成并覆盖全部分镜故事板',
          plannerProviderId: 'harness:codex',
          plannerModel: 'codex-local',
          requiresApproval: false,
          mediaKind: 'image',
          mediaBatchKind: 'storyboard',
          mediaProviderId: 'harness:codex',
          mediaModel: 'gpt-image-2',
        }),
      );
      expect(overwriteChain.steps).toHaveLength(2);
      expect(
        taskSchema.parse(await sendCore(server, 'task.run', { taskId: overwriteChain.id })).status,
      ).toBe('succeeded');
      expect(generateImage).toHaveBeenCalledTimes(8);
      // Concurrent boards must retain their authoritative scene reference;
      // availability of a preceding board must not determine correctness.
      expect(
        (generateImage.mock.calls[7]?.[0]?.referenceImagePaths as string[] | undefined)?.[0],
      ).toEqual(
        (generateImage.mock.calls[4]?.[0]?.referenceImagePaths as string[] | undefined)?.[0],
      );

      const fakeVideoProvider = (
        server as unknown as {
          providers: {
            get: (id: string) => {
              submitVideo: (input: Record<string, unknown>) => Promise<unknown>;
            };
          };
        }
      ).providers.get('fake');
      const submitVideo = vi.spyOn(fakeVideoProvider, 'submitVideo');
      const videoBatch = taskSchema.parse(
        await sendCore(server, 'task.create', {
          goal: '重新生成并覆盖“视频成片”阶段的全部资源。\n根据已审查的分镜生成镜头视频，保持角色、服装、空间和光线连续，最后组装成片。',
          plannerProviderId: 'fake',
          plannerModel: 'fake-text-v1',
          requiresApproval: false,
          mediaKind: 'video',
          mediaBatchKind: 'video',
          mediaProviderId: 'fake',
          mediaModel: 'fake-video-v1',
        }),
      );
      expect(videoBatch.steps).toHaveLength(2);
      expect(videoBatch.steps.map((step) => step.title)).toEqual([
        `Generate video 1/2: ${shotIds[0]}`,
        `Generate video 2/2: ${shotIds[1]}`,
      ]);
      for (const step of videoBatch.steps) {
        const prompt = String(step.input.prompt);
        expect(prompt.length).toBeLessThanOrEqual(28_000);
        expect(prompt).toContain('subject_definitions:');
        expect(prompt).toContain('<Picture 1> is the current storyboard sheet');
        expect(prompt).not.toContain('approved storyboard sheet');
        expect(prompt).toContain('detailed_description:');
        expect(prompt).toContain('Generate a 15s 16:9');
        expect(prompt).toContain('at most ONE physical instance');
        expect(prompt).not.toContain('…');
        expect(prompt).toContain('layered painted backgrounds');
        expect(prompt).toContain('DIALOGUE: none');
        expect(prompt).toContain('CAMERA:');
        expect(prompt).toContain('FORBIDDEN: do not show storyboard grids');
        expect(prompt).not.toContain('Creative request:');
        expect(prompt).not.toContain('重新生成并覆盖');
        expect(prompt).not.toContain('最后组装成片');
        expect(prompt).toContain('STYLE: Graphic 2D animation with simplified angular forms');
        expect(prompt).not.toContain('photorealistic');
        expect(prompt).not.toContain('live-action');
        expect(prompt).not.toContain('"screenplay"');
        expect(step.input.referenceTakeIds).toEqual(expect.any(Array));
        expect((step.input.referenceTakeIds as unknown[]).length).toBeGreaterThan(0);
        expect(step.input.referenceTakeIds).not.toContain(firstStoryboardTake.id);
        expect(step.input.generationStrategy).toBe('balanced');
      }
      expect(
        taskSchema.parse(await sendCore(server, 'task.run', { taskId: videoBatch.id })).status,
      ).toBe('succeeded');
      expect(submitVideo).toHaveBeenCalledTimes(2);
      for (const [request] of submitVideo.mock.calls) {
        expect(request).toMatchObject({
          tier: 'standard',
          resolution: '768p',
          promptOptimization: 'raw',
          aspectRatio: '16:9',
          durationSeconds: 15,
          referenceImageUrls: [
            expect.stringMatching(/^data:image\/jpeg;base64,/) as string,
            expect.stringMatching(/^data:image\/jpeg;base64,/) as string,
          ],
        });
        expect(request).not.toHaveProperty('firstFrameUrl');
      }
      const videoTakes = (
        await Promise.all(shotIds.map((shotId) => sendCore(server, 'take.list', { shotId })))
      )
        .flat()
        .map((take) => takeRecordSchema.parse(take))
        .filter((take) => take.artifact.mimeType === 'video/mp4');
      expect(videoTakes).toHaveLength(2);
      expect(
        videoTakes.every(
          (take) =>
            Array.isArray(take.generation.referenceTakeIds) &&
            take.generation.referenceTakeIds.length > 0,
        ),
      ).toBe(true);
    } finally {
      await server.close();
    }
  });

  it('loads an explicitly enabled development Plugin as a planning Provider', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-core-plugin-'));
    const entry = join(parent, 'plugin.mjs');
    await writeFile(
      entry,
      `let b='';process.stdin.on('data',c=>b+=c);process.stdin.on('end',()=>{const r=JSON.parse(b);process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:r.id,result:{text:'{"summary":"Add an alternate scene","actions":[{"type":"scene.create","title":"Agent scene","story_goal":"Reveal the signal"}]}',model:r.params.model,finishReason:'stop'}})+'\\n')})`,
    );
    const manifest = join(parent, 'openmovie.plugin.json');
    await writeFile(
      manifest,
      JSON.stringify({
        schemaVersion: 1,
        id: 'plugin.core_fixture',
        name: 'Core Fixture',
        apiVersion: '0.1.0',
        entry: 'plugin.mjs',
        capabilities: ['text.generate'],
      }),
    );
    const previous = process.env.OPENMOVIE_PLUGIN_DEV_MANIFESTS;
    process.env.OPENMOVIE_PLUGIN_DEV_MANIFESTS = manifest;
    const server = new CoreServer();
    try {
      const initialized = await server.handle({
        id: 'plugin-init',
        method: 'initialize',
        params: {
          protocolVersion: PROTOCOL_VERSION,
          client: { name: 'test', version: '0.0.0', platform: 'linux' },
        },
      });
      expect(initialized.ok).toBe(true);
      const listed = await server.handle({
        id: 'plugin-list',
        method: 'provider.list',
        params: {},
      });
      expect(listed).toMatchObject({
        ok: true,
        result: [
          expect.objectContaining({ id: 'fake' }),
          expect.objectContaining({ id: 'plugin.core_fixture' }),
        ],
      });
      const summary = projectSummarySchema.parse(
        await sendCore(server, 'project.create', {
          path: join(parent, 'movie'),
          title: 'Plugin Planning',
        }),
      );
      const scene = (await sendCore(server, 'movie.scene_create', {
        title: 'User scene',
        expectedRevisionId: summary.currentRevisionId,
        authorId: 'test',
      })) as { entity: { id: string }; revision: { id: string } };
      const shot = (await sendCore(server, 'movie.shot_create', {
        sceneId: scene.entity.id,
        durationUs: 1_000_000,
        expectedRevisionId: scene.revision.id,
        authorId: 'test',
      })) as { entity: { id: string } };
      const createTask = async (): Promise<void> => {
        const task = taskSchema.parse(
          await sendCore(server, 'task.create', {
            goal: 'Add an alternate scene',
            plannerProviderId: 'plugin.core_fixture',
            plannerModel: 'fixture-model',
            requiresApproval: false,
            targetShotId: shot.entity.id,
            mediaKind: 'none',
            mediaProviderId: 'fake',
            mediaModel: 'fake-image-v1',
          }),
        );
        expect(
          taskSchema.parse(await sendCore(server, 'task.run', { taskId: task.id })).status,
        ).toBe('succeeded');
      };
      await createTask();
      expect(await sendCore(server, 'proposal.list', { status: 'pending' })).toEqual([]);
      expect(await sendCore(server, 'proposal.list', { status: 'accepted' })).toEqual([
        expect.objectContaining({ status: 'accepted' }),
      ]);
      expect(await sendCore(server, 'movie.entity_list', { kind: 'scene' })).toHaveLength(2);

      const readOnlyTask = taskSchema.parse(
        await sendCore(server, 'task.create', {
          goal: '为什么这里会多出一个场景？',
          plannerProviderId: 'plugin.core_fixture',
          plannerModel: 'fixture-model',
          requiresApproval: false,
          mediaKind: 'none',
          mediaProviderId: 'fake',
          mediaModel: 'fake-image-v1',
        }),
      );
      expect(readOnlyTask.steps.map((step) => step.kind)).toEqual(['text.generate']);
      expect(
        taskSchema.parse(await sendCore(server, 'task.run', { taskId: readOnlyTask.id })).status,
      ).toBe('succeeded');
      expect(await sendCore(server, 'movie.entity_list', { kind: 'scene' })).toHaveLength(2);
      expect(await sendCore(server, 'proposal.list', { status: 'accepted' })).toHaveLength(1);
    } finally {
      await server.close();
      if (previous === undefined) delete process.env.OPENMOVIE_PLUGIN_DEV_MANIFESTS;
      else process.env.OPENMOVIE_PLUGIN_DEV_MANIFESTS = previous;
    }
  });

  it('requires approval for remote planning but preauthorizes explicit media generation', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-core-policy-'));
    const server = new CoreServer();
    try {
      let sequence = 0;
      const send = async (method: string, params: Record<string, unknown>): Promise<unknown> => {
        const response = await server.handle({ id: `policy-${sequence++}`, method, params });
        if (!response.ok) throw new Error(`${response.error.code}: ${response.error.message}`);
        return response.result;
      };
      let summary = projectSummarySchema.parse(
        await send('project.create', { path: join(parent, 'movie'), title: 'Policy Movie' }),
      );
      expect(summary.policies).toEqual({
        monthlyBudgetUsdMicros: null,
        remoteMediaPolicy: 'confirm',
      });
      const remoteTask = taskSchema.parse(
        await send('task.create', {
          goal: 'Remote planning request',
          plannerProviderId: 'remote_fixture',
          plannerModel: 'fixture-model',
          requiresApproval: false,
          mediaKind: 'none',
          mediaProviderId: 'fake',
          mediaModel: 'fake-image-v1',
        }),
      );
      expect(remoteTask.requiresApproval).toBe(true);
      expect(taskSchema.parse(await send('task.run', { taskId: remoteTask.id })).status).toBe(
        'awaiting_approval',
      );

      const preauthorizedRemoteTask = taskSchema.parse(
        await send('task.create', {
          goal: 'Pre-authorized complete production flow',
          plannerProviderId: 'remote_fixture',
          plannerModel: 'fixture-model',
          requiresApproval: false,
          userAuthorized: true,
          mediaKind: 'none',
          mediaProviderId: 'fake',
          mediaModel: 'fake-image-v1',
        }),
      );
      expect(preauthorizedRemoteTask.requiresApproval).toBe(false);

      const remoteVideoBatch = taskSchema.parse(
        await send('task.create', {
          goal: 'Generate the remaining videos',
          plannerProviderId: 'harness:codex',
          plannerModel: 'codex-local',
          requiresApproval: false,
          mediaKind: 'video',
          mediaBatchKind: 'video',
          mediaProviderId: 'vgenv',
          mediaModel: 'veo-3.1-fast-generate-preview',
        }),
      );
      expect(remoteVideoBatch.requiresApproval).toBe(false);
      expect(remoteVideoBatch.steps.every((step) => step.input.userAuthorized === true)).toBe(true);

      await send('project.policy_update', {
        expectedRevisionId: summary.currentRevisionId,
        monthlyBudgetUsdMicros: 5_000_000,
        remoteMediaPolicy: 'deny',
        authorId: 'test',
      });
      summary = projectSummarySchema.parse(await send('project.get_summary', {}));
      expect(summary.policies).toEqual({
        monthlyBudgetUsdMicros: 5_000_000,
        remoteMediaPolicy: 'deny',
      });
    } finally {
      await server.close();
    }
  });

  it('routes project editing, timeline, feedback, storage, and Revision commands', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-core-commands-'));
    const importedPath = join(parent, 'reference.png');
    await writeFile(
      importedPath,
      Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from('fixture')]),
    );
    const server = new CoreServer();
    try {
      const summary = projectSummarySchema.parse(
        await sendCore(server, 'project.create', {
          path: join(parent, 'movie'),
          title: 'Command Surface',
        }),
      );
      const character = (await sendCore(server, 'movie.character_create', {
        name: 'Mira',
        appearance: 'Silver coat',
        expectedRevisionId: summary.currentRevisionId,
        authorId: 'test',
      })) as { entity: Record<string, unknown>; revision: { id: string } };
      const scene = (await sendCore(server, 'movie.scene_create', {
        title: 'Arrival',
        storyGoal: 'Introduce the city',
        expectedRevisionId: character.revision.id,
        authorId: 'test',
      })) as { entity: { id: string }; revision: { id: string } };
      const shot = (await sendCore(server, 'movie.shot_create', {
        sceneId: scene.entity.id,
        durationUs: 2_000_000,
        framing: 'wide',
        expectedRevisionId: scene.revision.id,
        authorId: 'test',
      })) as { entity: Record<string, unknown>; revision: { id: string } };

      expect(await sendCore(server, 'movie.entity_list', { kind: 'character' })).toHaveLength(1);
      expect(await sendCore(server, 'movie.entity_list', { kind: 'scene' })).toHaveLength(1);
      expect(await sendCore(server, 'movie.entity_list', { kind: 'shot' })).toHaveLength(1);
      const updatedShot = (await sendCore(server, 'movie.entity_update', {
        entity: {
          ...shot.entity,
          camera: { framing: 'close-up', movement: 'locked' },
        },
        expectedEntityRevision: shot.entity.revision,
        expectedRevisionId: shot.revision.id,
        authorType: 'user',
        authorId: 'test',
        message: 'Tighten the shot',
      })) as {
        entity: { camera: { framing: string }; revision: number };
        revision: { id: string };
      };
      expect(updatedShot.entity).toMatchObject({ camera: { framing: 'close-up' }, revision: 1 });

      const story = (await sendCore(server, 'story.update', {
        premise: 'A courier reaches a silent city.',
        themes: ['memory'],
        world: 'A flooded metropolis',
        rules: ['No spoken exposition'],
        visualLanguage: {
          style: 'Cut-paper stop motion',
          color_palette: ['indigo', 'paper white'],
          camera_language: 'Locked tableaux with measured pans',
          lighting_language: 'Layered silhouette lighting',
          texture: 'Hand-cut paper fibers and shallow relief',
        },
        expectedRevisionId: updatedShot.revision.id,
        authorId: 'test',
      })) as { revision: { id: string } };
      expect(await sendCore(server, 'story.get')).toMatchObject({
        brief: { premise: 'A courier reaches a silent city.' },
        bible: {
          themes: ['memory'],
          visual_language: { style: 'Cut-paper stop motion' },
        },
      });
      const assembled = (await sendCore(server, 'timeline.assemble', {
        expectedRevisionId: story.revision.id,
        authorId: 'test',
      })) as { timeline: { video_tracks: Array<{ clips: unknown[] }> }; revision: { id: string } };
      expect(assembled.timeline.video_tracks[0]?.clips).toHaveLength(1);
      expect(await sendCore(server, 'timeline.get')).toMatchObject({ revision: 1 });

      const feedback = (await sendCore(server, 'feedback.create', {
        targetType: 'shot',
        targetId: shot.entity.id,
        body: 'Hold the close-up longer',
        authorId: 'reviewer',
        timeRangeUs: { startUs: 100_000, endUs: 500_000 },
      })) as { id: string };
      expect(await sendCore(server, 'feedback.list', { status: 'open' })).toMatchObject([
        { id: feedback.id, targetId: shot.entity.id },
      ]);
      expect(
        await sendCore(server, 'feedback.resolve', {
          feedbackId: feedback.id,
          revisionId: assembled.revision.id,
        }),
      ).toMatchObject({ status: 'resolved', resolutionRevisionId: assembled.revision.id });

      expect(await sendCore(server, 'object.import', { path: importedPath })).toMatchObject({
        mimeType: 'image/png',
      });
      expect(await sendCore(server, 'project.doctor', { deep: true })).toMatchObject({
        status: 'healthy',
      });
      expect(await sendCore(server, 'project.storage_report')).toHaveProperty('totalBytes');
      expect(
        await sendCore(server, 'project.storage_clean', { categories: ['cache', 'previews'] }),
      ).toHaveProperty('reclaimableBytes');
      const revisions = (await sendCore(server, 'revision.list', { limit: 100 })) as Array<{
        id: string;
      }>;
      expect(revisions.length).toBeGreaterThan(4);
      expect(
        await sendCore(server, 'revision.diff', { revisionId: assembled.revision.id }),
      ).toHaveProperty('files');
      expect(await sendCore(server, 'revision.working_changes')).toEqual([]);
      const currentRevision = revisions[0];
      const historicalRevision = revisions.at(-1);
      if (!currentRevision || !historicalRevision) throw new Error('Expected Revision history');
      expect(
        await sendCore(server, 'revision.restore', {
          revisionId: historicalRevision.id,
          expectedRevisionId: currentRevision.id,
          authorId: 'user_local',
        }),
      ).toMatchObject({ parentId: currentRevision.id, authorId: 'user_local' });
    } finally {
      await server.close();
    }
  }, 15_000);

  it('configures Provider protocols and persists task, Take, evaluation, and usage state', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-core-task-surface-'));
    const root = join(parent, 'movie');
    const server = new CoreServer();
    try {
      const summary = projectSummarySchema.parse(
        await sendCore(server, 'project.create', { path: root, title: 'Task Surface' }),
      );
      const scene = (await sendCore(server, 'movie.scene_create', {
        title: 'Opening',
        expectedRevisionId: summary.currentRevisionId,
        authorId: 'test',
      })) as { entity: { id: string }; revision: { id: string } };
      const shot = (await sendCore(server, 'movie.shot_create', {
        sceneId: scene.entity.id,
        durationUs: 1_000_000,
        expectedRevisionId: scene.revision.id,
        authorId: 'test',
      })) as { entity: { id: string }; revision: { id: string } };

      await sendCore(server, 'provider.configure_openai_compatible', {
        id: 'chat-fixture',
        baseUrl: 'https://example.invalid/v1/',
        apiKey: 'test-key',
        imageGeneration: true,
      });
      await sendCore(server, 'provider.configure_openai_responses', {
        id: 'responses-fixture',
        baseUrl: 'https://example.invalid/v1/',
        apiKey: 'test-key',
      });
      await sendCore(server, 'provider.configure_http_video', {
        id: 'video-fixture',
        baseUrl: 'https://example.invalid/v1/',
        apiKey: 'test-key',
        path: 'jobs',
      });
      expect(await sendCore(server, 'provider.list')).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'chat-fixture' }),
          expect.objectContaining({ id: 'responses-fixture' }),
          expect.objectContaining({ id: 'video-fixture' }),
        ]),
      );

      const task = taskSchema.parse(
        await sendCore(server, 'task.create', {
          goal: 'Generate a deterministic opening frame',
          plannerProviderId: 'fake',
          plannerModel: 'fake-text-v1',
          requiresApproval: false,
          targetShotId: shot.entity.id,
          mediaKind: 'image',
          mediaProviderId: 'fake',
          mediaModel: 'fake-image-v1',
        }),
      );
      expect(taskSchema.parse(await sendCore(server, 'task.run', { taskId: task.id })).status).toBe(
        'succeeded',
      );
      expect(await sendCore(server, 'task.list')).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: task.id, status: 'succeeded' })]),
      );
      expect(
        await sendCore(server, 'task.events', { taskId: task.id, afterSequence: 0 }),
      ).not.toHaveLength(0);
      const take = takeRecordSchema
        .array()
        .parse(await sendCore(server, 'take.list', { shotId: shot.entity.id }))[0];
      if (!take) throw new Error('Expected a generated Take');
      const generationPrompt = take.generation.prompt;
      if (typeof generationPrompt !== 'string') throw new Error('Expected a stored prompt');
      expect(generationPrompt).toContain('authoritative source of truth');
      expect(generationPrompt).toContain(shot.entity.id);
      expect(await sendCore(server, 'evaluation.list', { takeId: take.id })).not.toHaveLength(0);
      const analysisTask = taskSchema.parse(
        await sendCore(server, 'analysis.create_task', {
          takeId: take.id,
          providerId: 'fake',
          model: 'fake-vision-v1',
          prompt: 'Describe the opening frame',
        }),
      );
      expect(
        taskSchema.parse(await sendCore(server, 'task.run', { taskId: analysisTask.id })).status,
      ).toBe('succeeded');
      expect(await sendCore(server, 'analysis.list', { takeId: take.id })).toMatchObject([
        { kind: 'image', summary: 'Fake visual analysis: Describe the opening frame' },
      ]);
      const selected = (await sendCore(server, 'take.select', {
        takeId: take.id,
        expectedRevisionId: shot.revision.id,
        authorId: 'test',
      })) as { revisionId: string };
      const renderTask = taskSchema.parse(
        await sendCore(server, 'timeline.render_create_task', {
          sourceRevisionId: selected.revisionId,
        }),
      );
      expect(
        taskSchema.parse(await sendCore(server, 'task.cancel', { taskId: renderTask.id })).status,
      ).toBe('cancelled');

      const approvalTask = taskSchema.parse(
        await sendCore(server, 'task.create', {
          goal: 'Generate another review frame',
          plannerProviderId: 'fake',
          plannerModel: 'fake-text-v1',
          requiresApproval: true,
          targetShotId: shot.entity.id,
          mediaKind: 'image',
          mediaProviderId: 'fake',
          mediaModel: 'fake-image-v1',
        }),
      );
      expect(approvalTask.requiresApproval).toBe(false);
      expect(
        taskSchema.parse(await sendCore(server, 'task.run', { taskId: approvalTask.id })).status,
      ).toBe('succeeded');
      expect(await sendCore(server, 'timeline.render_list')).toEqual([]);
      expect(await sendCore(server, 'provider.usage_summary')).toMatchObject({ runCount: 3 });

      await sendCore(server, 'project.close');
      expect(
        await sendCore(server, 'project.open', { path: root, takeoverStaleLock: false }),
      ).toMatchObject({ title: 'Task Surface' });
      expect(await sendCore(server, 'task.list')).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: task.id, status: 'succeeded' })]),
      );
    } finally {
      await server.close();
    }
  });

  it('renders a selected Take into a persisted Current Cut when FFmpeg is available', async () => {
    if (!(await new FfmpegTimelineRenderer().detect()).available) return;
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-core-render-'));
    const server = new CoreServer();
    try {
      let sequence = 0;
      const send = async (method: string, params: Record<string, unknown>): Promise<unknown> => {
        const response = await server.handle({ id: `render-${sequence++}`, method, params });
        if (!response.ok) throw new Error(`${response.error.code}: ${response.error.message}`);
        return response.result;
      };
      let summary = projectSummarySchema.parse(
        await send('project.create', { path: join(parent, 'movie'), title: 'Rendered Movie' }),
      );
      const scene = (await send('movie.scene_create', {
        title: 'Opening',
        expectedRevisionId: summary.currentRevisionId,
        authorId: 'test',
      })) as { entity: { id: string }; revision: { id: string } };
      const shot = (await send('movie.shot_create', {
        sceneId: scene.entity.id,
        durationUs: 250_000,
        expectedRevisionId: scene.revision.id,
        authorId: 'test',
      })) as { entity: { id: string }; revision: { id: string } };
      const generated = taskSchema.parse(
        await send('task.create', {
          goal: 'Create a fixture frame',
          plannerProviderId: 'fake',
          plannerModel: 'fake-text-v1',
          requiresApproval: false,
          targetShotId: shot.entity.id,
          mediaKind: 'image',
          mediaProviderId: 'fake',
          mediaModel: 'fake-image-v1',
        }),
      );
      expect(taskSchema.parse(await send('task.run', { taskId: generated.id })).status).toBe(
        'succeeded',
      );
      const take = takeRecordSchema
        .array()
        .parse(await send('take.list', { shotId: shot.entity.id }))[0];
      if (!take) throw new Error('Expected generated Take');
      const selected = (await send('take.select', {
        takeId: take.id,
        expectedRevisionId: shot.revision.id,
        authorId: 'test',
      })) as { revisionId: string };
      const assembled = (await send('timeline.assemble', {
        expectedRevisionId: selected.revisionId,
        authorId: 'test',
      })) as { revision: { id: string } };
      summary = projectSummarySchema.parse(await send('project.get_summary', {}));
      expect(summary.currentRevisionId).toBe(assembled.revision.id);
      const renderTask = taskSchema.parse(
        await send('timeline.render_create_task', { sourceRevisionId: assembled.revision.id }),
      );
      expect(taskSchema.parse(await send('task.run', { taskId: renderTask.id })).status).toBe(
        'succeeded',
      );
      expect(
        timelineRenderRecordSchema.array().parse(await send('timeline.render_list', {}))[0],
      ).toMatchObject({ mimeType: 'video/mp4', durationUs: 250_000 });
    } finally {
      await server.close();
    }
  }, 30_000);

  it('runs the complete seven-stage production flow from source of truth to final cut', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-seven-stage-'));
    const plan = {
      summary: 'Build the reviewed seven-stage fixture film',
      actions: [
        {
          type: 'story.update',
          premise: 'A courier discovers that her city sky is an illusion.',
          genres: ['science fiction', 'mystery'],
          tone: ['cinematic', 'tense'],
          themes: ['truth', 'identity'],
          world: 'A flooded city survives beneath a projected sky.',
          rules: ['Projected lightning never casts a shadow.'],
          visual_language: {
            style: 'Graphic 2D animation with simplified angular forms',
            color_palette: ['deep navy', 'signal yellow', 'rain silver'],
            camera_language: 'Measured lateral compositions and restrained push-ins',
            lighting_language: 'Flat storm ambience separated by sharp lightning accents',
            texture: 'Visible ink contours and layered painted backgrounds',
          },
          main_plot: 'Mara follows a broken lightning cue to the hidden projector tower.',
          setup: 'Mara crosses the harbor during her nightly courier route.',
          inciting_incident: 'A lightning flash exposes a seam in the sky.',
          midpoint: 'Her compass points to the projector tower instead of north.',
          climax: 'Mara disables the false sky during a real storm.',
          resolution: 'The city sees real stars.',
          continuity_constraints: ['Mara carries the compass in her left hand.'],
        },
        {
          type: 'character.create',
          key: '@mara',
          name: 'Mara',
          role: 'Courier protagonist',
          motivation: 'Find the truth about her missing brother.',
          background: 'Raised by projection engineers at the harbor.',
          entrance: 'Crossing a flooded pier alone in cold rain.',
          arc: 'Obedient courier to public truth teller.',
          age_range: '30s',
          appearance: 'Compact build, scarred eyebrow, yellow oilskin coat.',
          body: 'Compact athletic build',
          face: 'Angular face with a right-eyebrow scar',
          hair: 'Short black rain-soaked hair',
          distinguishing_features: ['Silver compass'],
          wardrobe: ['Weathered yellow oilskin coat', 'Charcoal knit layers'],
          headwear: ['Black wool watch cap'],
          accessories: ['Silver compass', 'Canvas satchel'],
        },
        {
          type: 'scene.create',
          key: '@harbor',
          title: 'False Lightning',
          story_goal: 'Reveal the first flaw in the artificial sky.',
          summary: 'Mara witnesses impossible lightning and follows her compass.',
          location_description: 'Flooded harbor under a projected night sky.',
          point_of_view: 'Mara subjective',
          spatial_layout: 'Pier runs east-west; projector tower rises north of the seawall.',
          atmosphere: 'Cold rain, salt mist, false lightning',
          story_beats: ['Routine crossing', 'Impossible flash', 'Compass reaction'],
          emotional_from: 'weary',
          emotional_to: 'determined',
          state_changes: ['Mara begins to distrust the sky.'],
          character_refs: ['@mara'],
        },
        {
          type: 'shot.create',
          scene_id: '@harbor',
          duration_us: 250000,
          character_refs: ['@mara'],
          framing: 'medium wide',
          movement: 'slow push in',
          point_of_view: 'Mara subjective',
          lens: '35mm anamorphic',
          camera_angle: 'low eye-level',
          visual_description: 'Mara stops as false lightning tears a seam across the sky.',
          story_process: 'The first physical evidence breaks Mara’s trust in the city.',
          action: 'She raises the silver compass in her left hand.',
          lighting: 'Cold cyan flash with warm harbor practicals',
          composition: 'Mara lower-left, torn sky dominating negative space',
          audio_description: 'Rain, rigging, delayed synthetic thunder',
          dialogue_speaker_ref: '@mara',
          dialogue_text: '那不是闪电。',
          performance_emotion: 'suspicion turning into alarm',
          emotion_start: 'weary',
          emotion_end: 'alarmed certainty',
          final_prompt:
            'Cinematic rainy harbor, Mara in a yellow oilskin coat, anamorphic slow push-in, false lightning tearing the projected sky.',
          continuity_notes: ['Compass remains in left hand', 'Yellow coat is rain soaked'],
        },
      ],
    };
    const entry = join(parent, 'seven-stage-plugin.mjs');
    await writeFile(
      entry,
      `let b='';process.stdin.on('data',c=>b+=c);process.stdin.on('end',()=>{const r=JSON.parse(b);process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:r.id,result:{text:${JSON.stringify(JSON.stringify(plan))},model:r.params.model,finishReason:'stop'}})+'\\n')})`,
    );
    const manifest = join(parent, 'openmovie.plugin.json');
    await writeFile(
      manifest,
      JSON.stringify({
        schemaVersion: 1,
        id: 'plugin.seven_stage_fixture',
        name: 'Seven Stage Fixture',
        apiVersion: '0.1.0',
        entry: 'seven-stage-plugin.mjs',
        capabilities: ['text.generate'],
      }),
    );
    const previous = process.env.OPENMOVIE_PLUGIN_DEV_MANIFESTS;
    process.env.OPENMOVIE_PLUGIN_DEV_MANIFESTS = manifest;
    const server = new CoreServer();
    try {
      await sendCore(server, 'initialize', {
        protocolVersion: PROTOCOL_VERSION,
        client: { name: 'seven-stage-test', version: '0.0.0', platform: 'linux' },
      });
      await sendCore(server, 'project.create', {
        path: join(parent, 'movie'),
        title: 'Seven Stage Movie',
      });

      const authoringTask = taskSchema.parse(
        await sendCore(server, 'task.create', {
          goal: 'Create the complete source of truth and first storyboard shot',
          plannerProviderId: 'plugin.seven_stage_fixture',
          plannerModel: 'fixture-model',
          requiresApproval: false,
          mediaKind: 'none',
          mediaProviderId: 'fake',
          mediaModel: 'fake-image-v1',
        }),
      );
      const authored = taskSchema.parse(
        await sendCore(server, 'task.run', { taskId: authoringTask.id }),
      );
      expect(authored.status).toBe('succeeded');
      expect(authored.steps.map((step) => step.kind)).toEqual([
        'text.generate',
        'creative.review_plan',
        'proposal.create_from_plan',
      ]);
      expect(await sendCore(server, 'proposal.list', { status: 'pending' })).toEqual([]);

      const story = (await sendCore(server, 'story.get')) as {
        screenplay: { main_plot: string };
      };
      const characters = (await sendCore(server, 'movie.entity_list', {
        kind: 'character',
      })) as Array<{ id: string; review: { status: string }; wardrobe: unknown[] }>;
      const scenes = (await sendCore(server, 'movie.entity_list', { kind: 'scene' })) as Array<{
        id: string;
        review: { status: string };
      }>;
      const shots = (await sendCore(server, 'movie.entity_list', { kind: 'shot' })) as Array<{
        id: string;
        review: { status: string };
        prompt_bundle: { final_prompt: string };
      }>;
      const shot = shots[0];
      if (!shot) throw new Error('Expected the reviewed storyboard shot');
      expect(story.screenplay.main_plot).toContain('projector tower');
      expect(characters[0]).toMatchObject({ review: { status: 'passed' } });
      expect(characters[0]?.wardrobe).toHaveLength(1);
      expect(scenes[0]).toMatchObject({ review: { status: 'passed' } });
      expect(shot).toMatchObject({ review: { status: 'passed' } });
      expect(shot.prompt_bundle.final_prompt).toContain('Cinematic rainy harbor');

      const generate = async (goal: string, mediaKind: 'image' | 'video'): Promise<Task> => {
        const task = taskSchema.parse(
          await sendCore(server, 'task.create', {
            goal,
            plannerProviderId: 'fake',
            plannerModel: 'fake-text-v1',
            requiresApproval: false,
            targetShotId: shot.id,
            mediaKind,
            mediaProviderId: 'fake',
            mediaModel: mediaKind === 'image' ? 'fake-image-v1' : 'fake-video-v1',
          }),
        );
        return taskSchema.parse(await sendCore(server, 'task.run', { taskId: task.id }));
      };

      expect(
        (await generate('Generate Mara character turnaround and expression sheet', 'image')).status,
      ).toBe('succeeded');
      expect(
        (await generate('Generate the reviewed cinematic storyboard frame', 'image')).status,
      ).toBe('succeeded');
      expect(
        (await generate('Generate the shot video from the reviewed storyboard', 'video')).status,
      ).toBe('succeeded');

      const takes = takeRecordSchema
        .array()
        .parse(await sendCore(server, 'take.list', { shotId: shot.id }));
      expect(takes.filter((take) => take.artifact.mimeType === 'image/png')).toHaveLength(2);
      expect(takes.filter((take) => take.artifact.mimeType === 'video/mp4')).toHaveLength(1);
      for (const take of takes) {
        expect(await sendCore(server, 'evaluation.list', { takeId: take.id })).not.toHaveLength(0);
        const prompt = take.generation.prompt;
        if (typeof prompt !== 'string') throw new Error('Expected source-of-truth prompt');
        if (take.artifact.mimeType === 'video/mp4') {
          expect(prompt).toContain('detailed_description:');
          expect(prompt).toContain('DIALOGUE:');
          expect(prompt).toContain('<Subject 1> (S1) speaks until');
          expect(prompt).toContain('<d>[Mandarin Chinese] 那不是闪电。</d>');
          expect(prompt).toContain('SOUND:');
          expect(prompt).toContain('FORBIDDEN: do not show storyboard grids');
          expect(prompt.match(/那不是闪电。/g)).toHaveLength(1);
          expect(prompt).not.toContain('Generate the shot video from the reviewed storyboard');
        } else {
          expect(prompt).toContain('authoritative source of truth');
        }
        expect(prompt).toContain('Weathered yellow oilskin coat');
      }

      const storyboardTake = takes.find(
        (take) =>
          take.artifact.mimeType === 'image/png' &&
          typeof take.generation.prompt === 'string' &&
          take.generation.prompt.includes('reviewed cinematic storyboard'),
      );
      if (!storyboardTake) throw new Error('Expected storyboard Take');
      const summary = projectSummarySchema.parse(await sendCore(server, 'project.get_summary'));
      const selected = (await sendCore(server, 'take.select', {
        takeId: storyboardTake.id,
        expectedRevisionId: summary.currentRevisionId,
        authorId: 'seven_stage_test',
      })) as { revisionId: string };
      const assembled = (await sendCore(server, 'timeline.assemble', {
        expectedRevisionId: selected.revisionId,
        authorId: 'seven_stage_test',
      })) as { revision: { id: string }; timeline: { video_tracks: Array<{ clips: unknown[] }> } };
      expect(assembled.timeline.video_tracks[0]?.clips).toHaveLength(1);

      if ((await new FfmpegTimelineRenderer().detect()).available) {
        const renderTask = taskSchema.parse(
          await sendCore(server, 'timeline.render_create_task', {
            sourceRevisionId: assembled.revision.id,
          }),
        );
        expect(
          taskSchema.parse(await sendCore(server, 'task.run', { taskId: renderTask.id })).status,
        ).toBe('succeeded');
        expect(
          timelineRenderRecordSchema.array().parse(await sendCore(server, 'timeline.render_list')),
        ).toHaveLength(1);
      }

      expect(await sendCore(server, 'project.doctor', { deep: true })).toMatchObject({
        status: 'healthy',
      });
    } finally {
      await server.close();
      if (previous === undefined) delete process.env.OPENMOVIE_PLUGIN_DEV_MANIFESTS;
      else process.env.OPENMOVIE_PLUGIN_DEV_MANIFESTS = previous;
    }
  }, 30_000);
});
