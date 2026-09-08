import { describe, expect, it } from 'vitest';
import { characterSchema, sceneSchema, shotSchema, propSchema } from '@openmovie/movie-ir';
import type { ProjectStore, TakeRecord } from '@openmovie/project-store';
import {
  storyboardReferenceImagePaths,
  storyboardGenerationPrompt,
  videoGenerationPrompt,
  videoReferenceTakeIds,
} from './server.js';

function fixture() {
  const header = { schema_version: 0, revision: 0 };
  const characters = ['jean', 'traveler', 'paimon'].map((name) =>
    characterSchema.parse({
      ...header,
      type: 'character',
      id: `char_${name}`,
      name,
      identity: { face: `${name} distinctive face`, hair: `${name} unique hair` },
      voice: { description: `${name} stable voice` },
    }),
  );
  const scene = sceneSchema.parse({
    ...header,
    type: 'scene',
    id: 'scene_current',
    order: 0,
    title: 'Current square',
    characters: characters.map((item) => item.id),
  });
  const previous = shotSchema.parse({
    ...header,
    type: 'shot',
    id: 'shot_previous',
    scene: scene.id,
    order: 0,
    duration_us: 15_000_000,
    characters: ['char_venti'],
  });
  const shot = shotSchema.parse({
    ...header,
    type: 'shot',
    id: 'shot_current',
    scene: scene.id,
    order: 1,
    duration_us: 15_000_000,
    characters: characters.map((item) => item.id),
    action: 'Jean holds the sealed core. The traveler turns. Paimon watches.',
    visual_description:
      '0–4s the three wait; 4–8s cut to Jean; 8–12s she speaks; 12–15s the traveler nods.',
    camera_beats: [
      [0, 3],
      [3, 8],
      [8, 15],
    ].map(([start, end], index) => ({
      start_seconds: start,
      end_seconds: end,
      character_refs: index === 2 ? ['char_jean'] : characters.map((item) => item.id),
      setting: 'The northern gate of the square',
      blocking: 'jean stands at the gate; the traveler and paimon stay outside her closeup.',
      action:
        index === 2
          ? 'jean holds the sealed core still and speaks.'
          : 'traveler turns toward jean; paimon waits.',
      camera:
        index === 2 ? 'Locked closeup of jean with readable lips' : 'Static eye-level wide view',
      lighting: 'Soft blue daylight',
      sound: 'Low wind, no combat',
      start_frame: 'jean faces the gate',
      end_frame: 'jean lowers her eyes',
    })),
    dialogue_lines: [
      {
        speaker: characters[0]!.id,
        text: '城里的孩子还在等我们，我们一定要守住这里。',
        start_us: 8_000_000,
        end_us: 10_000_000,
      },
    ],
  });
  const props = [
    propSchema.parse({ ...header, type: 'prop', id: 'prop_core', name: 'sealed core' }),
    propSchema.parse({
      ...header,
      type: 'prop',
      id: 'prop_unused',
      name: 'unused sword',
      character_refs: [characters[0]!.id],
    }),
  ];
  const take = (id: string, type: TakeRecord['target']['type'], target: string, selected = true) =>
    ({
      id,
      target: { type, id: target },
      selected,
      createdAt: '2026-09-08T00:00:00.000Z',
      artifact: { objectUri: `/objects/${id}.png`, byteSize: 500_000, mimeType: 'image/png' },
      provider: { providerId: 'harness:codex' },
    }) as unknown as TakeRecord;
  const takes = [
    ...characters.map((character) => take(`take_${character.id}`, 'character', character.id)),
    take('take_board', 'shot', shot.id),
    take('take_scene', 'scene', scene.id),
    take('take_core', 'prop', 'prop_core'),
    take('take_unused', 'prop', 'prop_unused'),
    take('take_previous', 'shot', previous.id),
    {
      ...take('take_new_unselected', 'character', characters[0]!.id, false),
      createdAt: '2026-09-09T00:00:00.000Z',
    },
  ];
  const project = {
    readManifest: () =>
      Promise.resolve({
        project: { title: 'Test' },
        delivery: { frame_rate: { numerator: 24, denominator: 1 }, width: 1920, height: 1080 },
      }),
    movies: {
      list: (kind: string) =>
        Promise.resolve(
          { character: characters, scene: [scene], shot: [previous, shot], prop: props }[kind],
        ),
      getStory: () =>
        Promise.resolve({
          bible: {
            visual_language: {
              style: 'Project-defined cel animation',
              color_palette: ['silver', 'blue'],
              camera_language: 'quiet closeups',
              lighting_language: 'soft',
              texture: 'painted backgrounds, FINAL_STYLE_SENTINEL',
            },
          },
        }),
    },
    media: {
      listTakes: () => takes,
      getTake: (id: string) => takes.find((item) => item.id === id),
    },
    objects: { resolveUri: (uri: string) => uri },
  } as unknown as ProjectStore;
  return { project, characters, shot, takes, props };
}

describe('multireference video direction', () => {
  it('keeps all three identities, the current full board and relevant designs in a deterministic order', async () => {
    const { project, characters, shot } = fixture();
    const ids = await videoReferenceTakeIds(project, shot.id);
    expect(ids).toEqual([
      ...characters.map((character) => `take_${character.id}`),
      'take_board',
      'take_core',
      'take_scene',
    ]);
    const prompt = await videoGenerationPrompt(
      project,
      '重新生成并覆盖“视频成片”阶段的全部资源。',
      shot.id,
      { referenceTakeIds: ids },
    );
    expect(prompt.length).toBeGreaterThan(1_900);
    expect(prompt.length).toBeLessThan(28_000);
    expect(prompt).toContain('<Subject 3> is paimon in <Picture 3>');
    expect(prompt).toContain('<Picture 4> is the current storyboard sheet');
    expect(prompt).toContain('<Subject 5> is the environment design in <Picture 6>');
    expect(prompt).toContain('FINAL_STYLE_SENTINEL');
    expect(prompt).toContain('[Shot 2] At 00:03.000');
    expect(prompt).toContain('[Shot 3] At 00:08.000');
    expect(prompt).toContain('jean stable voice');
    expect(prompt).toContain('城里的孩子还在等我们，我们一定要守住这里。</d>');
    expect(prompt).toContain('ONE physical instance');
    expect(prompt).not.toMatch(/cropped START|重新生成|…|unused sword|venti|4–8s cut to Jean/);
    const sections = [
      'subject_definitions:',
      'summary:',
      'retention_analysis:',
      'detailed_description:',
      'overall_soundscape:',
      'non_diegetic_music:',
    ];
    expect(sections.map((section) => prompt.indexOf(section))).toEqual(
      sections.map((section) => prompt.indexOf(section)).sort((a, b) => a - b),
    );
    for (const section of sections) expect(prompt).toContain(section);
    const detail = prompt.split('detailed_description:')[1]!;
    expect(detail.split('[Shot 3]')[0]).not.toContain('<d>');
    expect(detail.split('[Shot 3]')[1]).toContain('VISIBLE CAST: <Subject 1>.');
    expect(detail).toContain('<Subject 1> (S1) speaks until');
    expect(detail).toContain('SETTING: <Subject 5>');
    expect(detail).toContain('<Subject 1> holds the <Subject 4> still');
  });
  it('shares authored cuts and dialogue times with the storyboard instead of inventing equal slots', async () => {
    const { project, shot } = fixture();
    const prompt = await storyboardGenerationPrompt(project, '', shot.id);
    expect(prompt).toContain('exactly 3 chronological modules');
    expect(prompt).toContain('6 frames total');
    expect(prompt).toContain('[Shot 2 — 3.000s–8.000s]');
    expect(prompt).toContain('[Shot 3 — 8.000s–15.000s]');
    expect(prompt.split('[Shot 3 —')[0]).not.toContain('城里的孩子');
    expect(prompt).toContain('城里的孩子还在等我们，我们一定要守住这里。');
  });
  it('prioritizes all current character sheets over the previous board within the image limit', async () => {
    const { project, characters, shot } = fixture();
    expect(await storyboardReferenceImagePaths(project, shot.id)).toEqual([
      ...characters.map((character) => `/objects/take_${character.id}.png`),
      '/objects/take_scene.png',
      '/objects/take_core.png',
    ]);
  });
  it('fails before submission if a reference binds an unrelated character or old board', async () => {
    const { project, shot } = fixture();
    await expect(
      videoGenerationPrompt(project, '', shot.id, { referenceTakeIds: ['take_previous'] }),
    ).rejects.toThrow(/unrelated/);
  });
  it('does not populate an intentionally empty shot cast from the scene cast', async () => {
    const { project, shot } = fixture();
    shot.characters = [];
    shot.dialogue_lines = [];
    expect(await videoReferenceTakeIds(project, shot.id)).not.toContain('take_char_jean');
  });
  it('recognizes a named part of a compound core prop without pulling every owned prop', async () => {
    const { project, shot, props } = fixture();
    props[0]!.name = '古代风印核心与可分离风印碎片';
    shot.action = '旅行者拾起风印碎片。';
    const ids = await videoReferenceTakeIds(project, shot.id);
    expect(ids).toContain('take_core');
    expect(ids).not.toContain('take_unused');
  });
});
