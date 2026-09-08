import { describe, expect, it } from 'vitest';
import type { CameraBeat, Shot } from '@openmovie/movie-ir';
import {
  canShareStoryboardHandoff,
  scheduledDialogue,
  fitDialogueCameraPlan,
  splitDialogueCameraPlan,
  dialogueLanguage,
  validateCameraBeats,
} from './generation-direction.js';

const beat = (start: number, end: number, characters = ['jean']): CameraBeat => ({
  start_seconds: start,
  end_seconds: end,
  character_refs: characters,
  setting: 'Gate',
  blocking: 'jean at the gate',
  action: 'jean waits',
  camera: 'Locked closeup',
  lighting: 'Soft daylight',
  sound: 'Wind',
  start_frame: 'jean looks up',
  end_frame: 'jean nods',
});

const shot = (lines: NonNullable<Shot['dialogue_lines']>) => ({
  characters: ['jean', 'traveler'],
  duration_us: 15_000_000,
  dialogue: null,
  dialogue_lines: lines,
});
const line = (text: string, start = 0, end = 2, speaker = 'jean') => ({
  text,
  speaker,
  start_us: start * 1_000_000,
  end_us: end * 1_000_000,
  voice_description: 'calm and clear',
});

describe('generation direction', () => {
  it('splits overloaded scripts at authored cuts without losing or duplicating words and actions', () => {
    const source = {
      ...shot([
        line('这份命令用了骑士团的印记，却没有经过任何值班官。', 3.1, 7.1),
        line('关闭东侧城门，教堂立刻接收难民，所有调度公开记录。', 8, 12.6, 'traveler'),
      ]),
      camera_beats: [
        beat(0, 3.1, ['traveler']),
        beat(3.1, 7.4),
        beat(7.4, 12.8, ['traveler']),
        beat(12.8, 15, ['jean', 'traveler']),
      ].map((item, index) => ({ ...item, action: `Unique action ${index}` })),
    };
    const original = structuredClone(source);
    const segments = splitDialogueCameraPlan(source);
    expect(source).toEqual(original);
    expect(segments).toHaveLength(2);
    expect(segments.flatMap((segment) => segment.dialogue_lines.map((item) => item.text))).toEqual(
      source.dialogue_lines.map((item) => item.text),
    );
    expect(segments.flatMap((segment) => segment.camera_beats.map((item) => item.action))).toEqual(
      source.camera_beats.map((item) => item.action),
    );
    for (const segment of segments) {
      expect(segment.duration_us).toBe(15_000_000);
      expect(segment.camera_beats[0]!.start_seconds).toBe(0);
      expect(segment.camera_beats.at(-1)!.end_seconds).toBe(15);
      expect(() => scheduledDialogue(segment)).not.toThrow();
      expect(splitDialogueCameraPlan(segment)).toEqual([segment]);
    }
    expect(() =>
      splitDialogueCameraPlan({
        ...shot([line('请坚持住'.repeat(30), 1, 4)]),
        camera_beats: [beat(0, 15)],
      }),
    ).toThrow(/单个摄影镜头/);
  });
  it('repairs a line straddling a cut, redistributing time before storyboard generation', () => {
    const source = {
      ...shot([
        line('边境哨站同时失联，补给队也没有回来。', 2.5, 5.8),
        line('这不是普通袭击，是旧装置的钥匙。', 7.4, 10.7, 'traveler'),
      ]),
      camera_beats: [
        beat(0, 3, ['jean', 'traveler']),
        beat(3, 7),
        beat(7, 11, ['traveler']),
        beat(11, 15, ['jean', 'traveler']),
      ],
    };
    const original = structuredClone(source);
    const fitted = fitDialogueCameraPlan(source);
    expect(source).toEqual(original);
    expect(fitted.dialogue_lines.map((item) => item.text)).toEqual(
      source.dialogue_lines.map((item) => item.text),
    );
    expect(fitted.camera_beats.map((item) => item.action)).toEqual(
      source.camera_beats.map((item) => item.action),
    );
    expect(
      fitted.camera_beats[1]!.end_seconds - fitted.camera_beats[1]!.start_seconds,
    ).toBeGreaterThan(4);
    expect(fitted.dialogue_lines[0]!.start_us).toBeGreaterThan(
      fitted.camera_beats[1]!.start_seconds * 1e6,
    );
    expect(fitted.dialogue_lines[0]!.end_us).toBeLessThan(
      fitted.camera_beats[1]!.end_seconds * 1e6,
    );
    expect(fitted.camera_beats.at(-1)!.end_seconds).toBe(15);
    expect(() => scheduledDialogue(fitted)).not.toThrow();
    expect(fitDialogueCameraPlan(fitted)).toEqual(fitted);
  });
  it('preserves valid cuts and refuses to truncate impossible dialogue or invent a visible speaker', () => {
    const valid = { ...shot([line('快走', 2, 4)]), camera_beats: [beat(0, 15)] };
    expect(fitDialogueCameraPlan(valid)).toEqual(valid);
    expect(() =>
      fitDialogueCameraPlan({
        ...shot([line('请坚持住'.repeat(30), 1, 4)]),
        camera_beats: [beat(0, 15)],
      }),
    ).toThrow(/需要拆分脚本/);
    expect(() =>
      fitDialogueCameraPlan({
        ...shot([line('快走', 1, 2)]),
        camera_beats: [beat(0, 15, ['traveler'])],
      }),
    ).toThrow(/可见说话镜头/);
  });
  it('validates complete timelines, cast membership, gaps and overlaps', () => {
    expect(() => validateCameraBeats([beat(0, 3), beat(3, 15)], ['jean'])).not.toThrow();
    for (const beats of [[beat(0, 3), beat(4, 15)], [beat(0, 5), beat(4, 15)], [beat(0, 14)]]) {
      expect(() => validateCameraBeats(beats, ['jean'])).toThrow();
    }
    expect(() => validateCameraBeats([beat(0, 15, ['jean', 'jean'])], ['jean'])).toThrow(
      /不能重复/,
    );
    expect(() => validateCameraBeats([beat(0, 15, ['unknown'])], ['jean'])).toThrow(/可见角色/);
  });
  it('keeps a complete line inside its authored speaking camera shot', () => {
    const text = '城里的孩子还在等着我们回去，一定要坚持住。';
    const result = scheduledDialogue({
      ...shot([line(text, 8, 9)]),
      camera_beats: [beat(0, 8, ['traveler']), beat(8, 15)],
    });
    expect(result[0]!.text).toBe(text);
    expect(result[0]!.start_us).toBeGreaterThanOrEqual(8_000_000);
    expect(result[0]!.end_us).toBeLessThanOrEqual(14_600_000);
    expect(result[0]!.end_us - result[0]!.start_us).toBeGreaterThan(5_000_000);
  });
  it('rejects speech that cannot fit before a cut or whose speaker is off-screen', () => {
    expect(() =>
      scheduledDialogue({
        ...shot([line('城里的孩子还在等我们，一定要守住这里。', 1, 2)]),
        camera_beats: [beat(0, 3), beat(3, 15)],
      }),
    ).toThrow(/对应摄影镜头内/);
    expect(() =>
      scheduledDialogue({
        ...shot([line('快走', 1, 2)]),
        camera_beats: [beat(0, 3, ['traveler']), beat(3, 15)],
      }),
    ).toThrow(/说话人/);
  });
  it('normalizes language without placing performance directions in the speech language tag', () => {
    expect(dialogueLanguage('你好', '中文普通话；清晰、温和的少女声线')).toBe('Mandarin Chinese');
    expect(dialogueLanguage('你好', '中文粤语')).toBe('Cantonese');
    expect(dialogueLanguage('こんにちは')).toBe('Japanese');
  });
  it('expands rushed lines without changing their words and avoids overlaps', () => {
    const original = [
      line('城里的孩子还在等着我们回去，一定要坚持住。', 1, 3),
      line('我会守住这里。', 3, 5, 'traveler'),
    ];
    const result = scheduledDialogue(shot(original));
    expect(result.map((item) => item.text)).toEqual(original.map((item) => item.text));
    expect(result[0]!.end_us - result[0]!.start_us).toBeGreaterThan(5_000_000);
    expect(result[1]!.start_us).toBeGreaterThan(result[0]!.end_us);
    expect(result[1]!.end_us).toBeLessThanOrEqual(14_600_000);
    expect(original[0]!.end_us).toBe(3_000_000);
  });
  it('preserves valid authored timing and pauses', () => {
    expect(scheduledDialogue(shot([line('快走！', 2, 5)]))).toEqual([line('快走！', 2, 5)]);
  });
  it('rejects overloaded dialogue instead of truncating or rushing it', () => {
    expect(() => scheduledDialogue(shot([line('请坚持住'.repeat(20))]))).toThrow(/对白过长/);
  });
  it('does not hide unknown speakers or silently drop a third line', () => {
    expect(() => scheduledDialogue(shot([line('Hello', 0, 2, 'unknown')]))).toThrow(/角色名单/);
    expect(scheduledDialogue(shot([line('走'), line('停'), line('好')]))).toHaveLength(3);
  });
  it('uses a measured duration for English and mixed-language speech too', () => {
    const result = scheduledDialogue(
      shot([line('Jean, please keep the northern gate open for the children.', 0, 1)]),
    );
    expect(result[0]!.end_us - result[0]!.start_us).toBeGreaterThan(4_000_000);
  });
  it('never copies a previous board across a changed cast or location', () => {
    const first = { scene: 'square', characters: ['jean', 'traveler'] } as Shot;
    expect(canShareStoryboardHandoff(undefined, first)).toBe(false);
    expect(canShareStoryboardHandoff(first, { ...first, characters: ['traveler', 'jean'] })).toBe(
      true,
    );
    expect(canShareStoryboardHandoff(first, { ...first, characters: ['venti'] })).toBe(false);
    expect(canShareStoryboardHandoff(first, { ...first, scene: 'windrise' })).toBe(false);
  });
});
