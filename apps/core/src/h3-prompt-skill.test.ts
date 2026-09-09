import { describe, expect, it, vi } from 'vitest';
import {
  h3RewriteInstructions,
  h3SkillRevision,
  rewriteH3Prompt,
  validateH3Rewrite,
  usesH3Model,
  normalizeH3Headings,
  prepareH3Prompt,
  recoverH3Prompt,
} from './h3-prompt-skill.js';

const baseline = `subject_definitions:
<Subject 1> is Mara in <Picture 1>.
<Picture 2> is the current storyboard sheet for [Shot 1] and [Shot 2].
summary:
[reference generation] A 15s sequence.
retention_analysis:
<Subject 1>: fully_preserved.
<Picture 2>: partially_preserved.
detailed_description:
Project-defined 2D style.
[Shot 1] Continue until 00:06.000. <Subject 1> waits at the gate.
[Shot 2] At 00:06.000, the shot cuts to <Subject 1>. At 00:07.000, <Subject 1> (S1) speaks until 00:10.000: <d>[Mandarin Chinese] 那不是闪电。</d> End at 00:15.000.
overall_soundscape:
Wind.
non_diegetic_music:
N/A`;
const input = { baseline, referenceCount: 2, durationSeconds: 15 };

describe('official H3 prompt writing skill', () => {
  it('restores the authored final boundary without another model call', () => {
    const candidate = baseline.replace(' End at 00:15.000.', '');
    const recovered = recoverH3Prompt(input, { baseline, candidate });
    expect(recovered).toContain('The sequence ends at 00:15.000.');
    expect(() => validateH3Rewrite(recovered!, input)).not.toThrow();
    expect(recoverH3Prompt(input, { baseline: baseline + 'changed', candidate })).toBeUndefined();
  });
  it('does not repair a missing dialogue endpoint even if it coincides with the video end', () => {
    const source = baseline.replace('speaks until 00:10.000', 'speaks until 00:15.000');
    const candidate = source
      .replace('speaks until 00:15.000', 'speaks')
      .replace(' End at 00:15.000.', '');
    expect(
      recoverH3Prompt({ ...input, baseline: source }, { baseline: source, candidate }),
    ).toBeUndefined();
  });
  it('normalizes equivalent numeric clocks without touching dialogue', () => {
    const candidate = baseline.replaceAll('00:06.000', '0:06.0').replace('00:10.000', '00:10');
    expect(prepareH3Prompt(candidate, input)).toBe(baseline);
    const spokenClock = baseline.replace('那不是闪电。', '00:30.000');
    const spokenInput = { ...input, baseline: spokenClock };
    expect(prepareH3Prompt(spokenClock, spokenInput)).toBe(spokenClock);
    expect(() => validateH3Rewrite(spokenClock, spokenInput)).not.toThrow();
  });
  it.each([
    baseline.replace('00:10.000', '00:09.000'),
    baseline.replace('End at 00:15.000.', 'End at 00:14.000.'),
    baseline.replace('End at 00:15.000.', 'End at 00:16.000.'),
    baseline.replace('[Shot 2] At 00:06.000', '[Shot 2] At 00:05.000'),
  ])('does not recover genuinely changed speech, cut or ending times', (candidate) => {
    expect(recoverH3Prompt(input, { baseline, candidate })).toBeUndefined();
  });
  it.each(['<Subject 1>(S1)', '<Subject 1>, (S1)', '**<Subject 1>** (S1)'])(
    'accepts equivalent adjacent speaker typography: %s',
    (speaker) => {
      expect(() =>
        validateH3Rewrite(baseline.replace('<Subject 1> (S1)', speaker), input),
      ).not.toThrow();
    },
  );
  it('retains rejected output for diagnosis without submitting or guessing the speaker', async () => {
    const record = vi.fn();
    const candidate = baseline.replace('(S1)', '(S2)');
    await expect(
      rewriteH3Prompt(input, () => Promise.resolve(JSON.stringify({ prompt: candidate })), record),
    ).rejects.toThrow(/第 1 条对白/);
    expect(record).toHaveBeenCalledWith({
      baseline,
      candidate,
      error: expect.stringContaining('预期 <Subject 1> (S1)') as string,
    });
  });
  it('does not inherit an earlier identity after a new unbound voice appears', () => {
    expect(() => validateH3Rewrite(baseline.replace(': <d>', ': (S2) says <d>'), input)).toThrow(
      /说话人/,
    );
  });
  it('loads the complete upstream skill and both applicable guides, not just a copied heading list', async () => {
    const instructions = await h3RewriteInstructions(input);
    expect(instructions).toContain('name: h3-prompt-writing');
    expect(instructions).toContain('## 7. Complete Example');
    expect(instructions).toContain('### 4.4 Speakers, Dialogue, and Singing');
    expect(instructions).not.toContain('### Case 4: L2VA');
    expect(instructions).not.toContain('### 2.2 Part Two Contains the Three Core Fields');
    expect(instructions).toContain('Selected mode: Ref2VA');
    expect(instructions).toContain(baseline);
    const generate = vi.fn(() => Promise.resolve(JSON.stringify({ prompt: baseline })));
    const result = await rewriteH3Prompt(input, generate);
    expect(generate).toHaveBeenCalledOnce();
    expect(result.skill).toMatchObject({
      name: 'h3-prompt-writing',
      revision: h3SkillRevision,
      mode: 'Ref2VA',
    });
    expect(result.skill.instructionsHash).toHaveLength(64);
  });
  it.each([
    [baseline.replace('那不是闪电。', '快走。'), /台词/],
    [baseline.replace('[Shot 2] At 00:06.000', '[Shot 2] At 00:05.000'), /切镜/],
    [baseline.replaceAll('<Picture 2>', '<Picture 3>'), /参考编号/],
    [baseline.replace('(S1)', '(S2)'), /说话人/],
    [baseline.replace('00:10.000', '00:11.000'), /时间/],
    [baseline.replace('subject_definitions:', 'definitions:'), /分段格式/],
    [baseline + '\n<cutoff>', /截断/],
  ])('rejects a rewritten prompt that changes the authored contract', (prompt, error) => {
    expect(() => validateH3Rewrite(prompt, input)).toThrow(error);
  });
  it('uses the three-field T2VA format only without references', () => {
    const text = `integrated_multimodal_description:
[Shot 1] A project-style empty gate remains still until 00:15.000.
overall_soundscape:
Wind.
non_diegetic_music:
N/A`;
    expect(() =>
      validateH3Rewrite(text, { baseline: text, referenceCount: 0, durationSeconds: 15 }),
    ).not.toThrow();
    expect(usesH3Model('minimax/h3')).toBe(true);
    expect(usesH3Model('MiniMax-H3')).toBe(true);
    expect(usesH3Model('fake-video-v1')).toBe(false);
  });
  it('fails safely rather than silently falling back to the old prompt', async () => {
    await expect(rewriteH3Prompt(input, () => Promise.resolve('No prompt'))).rejects.toThrow(
      /JSON/,
    );
    await expect(rewriteH3Prompt(input, () => Promise.resolve('{}'))).rejects.toThrow(
      /未返回提示词/,
    );
  });
  it.each(['### $1:', '**$1:**', '**$1**:', '`$1`:', '$1：', '## $1'])(
    'normalizes harmless heading formatting: %s',
    async (format) => {
      const decorated = baseline.replace(/^(\w+):$/gm, format);
      const result = await rewriteH3Prompt(input, () =>
        Promise.resolve(JSON.stringify({ prompt: decorated })),
      );
      expect(result.prompt).toBe(baseline);
    },
  );
  it('never normalizes dialogue and still rejects genuinely missing sections', async () => {
    const dialogue = '<d>[English]\n**summary:**\nDo not change this.</d>';
    expect(normalizeH3Headings(dialogue)).toBe(dialogue);
    await expect(
      rewriteH3Prompt(input, () =>
        Promise.resolve(
          JSON.stringify({
            prompt: baseline.replace('retention_analysis:', 'missing_section:'),
          }),
        ),
      ),
    ).rejects.toThrow(/识别到/);
  });
});
