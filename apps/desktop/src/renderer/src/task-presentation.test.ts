import { describe, expect, it } from 'vitest';

import type { Task } from '@openmovie/contracts';

import {
  completedVideoGenerationCount,
  taskErrorSummary,
  taskElapsedText,
  taskSkillActivity,
  taskResponseText,
  visibleExecutionSteps,
} from './task-presentation.js';

const task = (overrides: Partial<Task>): Task => ({
  id: 'task-1',
  goal: 'hello',
  status: 'succeeded',
  steps: [],
  createdAt: '2026-08-26T00:00:00.000Z',
  updatedAt: '2026-08-26T00:00:01.000Z',
  requiresApproval: false,
  ...overrides,
});

describe('task presentation', () => {
  it('shows the H3 writing phase separately from video generation', () => {
    const step: Task['steps'][number] = {
      id: 'video-1',
      kind: 'video.generate',
      title: 'Generate video 1/2',
      input: {},
      status: 'running',
      attempt: 1,
      output: { phase: 'h3.prompt-writing' },
    };
    expect(taskSkillActivity(step, 'zh-CN')).toContain('正在编写提示词');
    expect(
      taskSkillActivity({ ...step, output: { phase: 'video.ready' } }, 'zh-CN'),
    ).toBeUndefined();
    expect(taskSkillActivity({ ...step, status: 'failed' }, 'zh-CN')).toBeUndefined();
    expect(taskErrorSummary('H3 skill 改写改变了台词', 'zh-CN')).toContain('该镜头尚未提交');
  });
  it('distinguishes an image inactivity timeout from a bounded planning timeout', () => {
    expect(
      taskErrorSummary(
        'Codex image generation made no progress for 5 minutes and was stopped',
        'zh-CN',
      ),
    ).toContain('重试本张或继续生成剩余资源');
    expect(
      taskErrorSummary('Codex call exceeded its 5-minute limit and was stopped', 'zh-CN'),
    ).toContain('缩小任务范围');
    expect(
      taskErrorSummary(
        'Codex call exceeded its 5-minute limit and was stopped',
        'zh-CN',
        task({
          steps: [
            {
              id: 'step-image',
              kind: 'image.generate',
              title: 'Generate storyboard 2/8',
              input: {},
              status: 'failed',
              attempt: 1,
            },
          ],
        }),
      ),
    ).toContain('重试本张或继续生成剩余资源');
  });

  it('shows the conversational summary instead of internal plan JSON', () => {
    const result = taskResponseText(
      task({
        steps: [
          {
            id: 'step-1',
            kind: 'text.generate',
            title: 'Reply to the user',
            input: {},
            status: 'succeeded',
            attempt: 1,
            output: {
              text: '{"summary":"这是直接回复","actions":[]}',
            },
          },
        ],
      }),
      'zh-CN',
    );
    expect(result).toBe('这是直接回复');
  });

  it('cleans plan JSON persisted inside legacy proposal summaries', () => {
    const result = taskResponseText(
      task({
        steps: [
          {
            id: 'step-1',
            kind: 'proposal.create_from_plan',
            title: 'Prepare reviewable Movie IR actions',
            input: {},
            status: 'succeeded',
            attempt: 1,
            output: {
              proposal: null,
              summary: '{"summary":"只显示这句话","actions":[]}',
            },
          },
        ],
      }),
      'zh-CN',
    );
    expect(result).toBe('只显示这句话');
  });

  it('uses the final summary when a harness emits messages before and after tool calls', () => {
    const result = taskResponseText(
      task({
        steps: [
          {
            id: 'step-1',
            kind: 'text.generate',
            title: 'Reply to the user',
            input: {},
            status: 'succeeded',
            attempt: 1,
            output: {
              text: '{"summary":"正在读取工程","actions":[]}\n\n{"summary":"故事已经建立","actions":[{"type":"story.update"}]}',
            },
          },
        ],
      }),
      'zh-CN',
    );
    expect(result).toBe('故事已经建立');
  });

  it('hides conversational implementation steps but keeps real tool work', () => {
    const steps = visibleExecutionSteps(
      task({
        steps: [
          {
            id: 'step-1',
            kind: 'text.generate',
            title: 'Reply',
            input: {},
            status: 'succeeded',
            attempt: 1,
          },
          {
            id: 'step-2',
            kind: 'image.generate',
            title: 'Generate an image Take',
            input: {},
            status: 'running',
            attempt: 1,
          },
        ],
      }),
    );
    expect(steps.map((step) => step.kind)).toEqual(['image.generate']);
  });

  it('returns a resource confirmation for a completed image task', () => {
    expect(
      taskResponseText(
        task({
          steps: [
            {
              id: 'step-1',
              kind: 'image.generate',
              title: 'Generate an image Take',
              input: {},
              status: 'succeeded',
              attempt: 1,
            },
          ],
        }),
        'zh-CN',
      ),
    ).toContain('右侧资源区');
  });

  it('counts only completed video generation steps for incremental resource refreshes', () => {
    expect(
      completedVideoGenerationCount(
        task({
          steps: [
            {
              id: 'video-complete',
              kind: 'video.generate',
              title: 'Generate video 1/3',
              input: {},
              status: 'succeeded',
              attempt: 1,
            },
            {
              id: 'video-running',
              kind: 'video.generate',
              title: 'Generate video 2/3',
              input: {},
              status: 'running',
              attempt: 1,
            },
            {
              id: 'image-complete',
              kind: 'image.generate',
              title: 'Generate an image Take',
              input: {},
              status: 'succeeded',
              attempt: 1,
            },
          ],
        }),
      ),
    ).toBe(1);
  });

  it('shows live and final media task durations', () => {
    expect(
      taskElapsedText(
        task({ status: 'running', updatedAt: '2026-08-26T00:00:03.000Z' }),
        Date.parse('2026-08-26T00:01:05.000Z'),
      ),
    ).toBe('01:05');
    expect(
      taskElapsedText(
        task({ status: 'succeeded', updatedAt: '2026-08-26T01:02:03.000Z' }),
        Date.parse('2026-08-26T02:00:00.000Z'),
      ),
    ).toBe('1:02:03');
  });
});
