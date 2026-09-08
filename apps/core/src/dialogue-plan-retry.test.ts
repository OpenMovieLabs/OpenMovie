import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { ProjectStore } from '@openmovie/project-store';
import type { TaskEngine } from '@openmovie/task-engine';
import { CoreServer } from './server.js';

async function send(server: CoreServer, method: string, params: Record<string, unknown>) {
  const response = await server.handle({ id: 'timing-test', method, params });
  if (!response.ok) throw new Error(response.error.message);
  return response.result;
}

describe('cached dialogue plan repair', () => {
  it.each([false, true])(
    'reuses the failed plan only when its revision is unchanged (changed=%s)',
    async (changed) => {
      const root = join(await mkdtemp(join(tmpdir(), 'openmovie-timing-retry-')), 'movie');
      let server = new CoreServer();
      try {
        await send(server, 'project.create', { path: root, title: 'Timing test' });
        const { project, tasks } = server as unknown as {
          project: ProjectStore;
          tasks: TaskEngine;
        };
        const created = await project.movies.createCharacter({
          name: 'Mara',
          expectedRevisionId: project.revisions.currentRevisionId(),
          authorId: 'test',
        });
        const text = [
          '这份命令用了骑士团的印记，却没有经过任何值班官。',
          '关闭东侧城门，教堂立刻接收难民，所有调度公开记录。',
        ];
        const plan = {
          summary: 'Create a complete scene',
          actions: [
            { type: 'scene.create', key: '@gate', title: 'Gate', character_refs: ['Mara'] },
            {
              type: 'shot.create',
              scene_id: '@gate',
              duration_us: 15_000_000,
              character_refs: ['Mara'],
              action: 'All four actions',
              visual_description: 'Mara at the gate',
              story_process: 'Mara discovers a forged order then gives instructions',
              final_prompt: 'Mara at the gate',
              dialogue_lines: text.map((line, index) => ({
                speaker_ref: 'Mara',
                text: line,
                start_seconds: index === 0 ? 3.1 : 8,
                end_seconds: index === 0 ? 7.1 : 12.6,
              })),
              camera_beats: [
                [0, 3.1],
                [3.1, 7.4],
                [7.4, 12.8],
                [12.8, 15],
              ].map(([start, end], index) => ({
                start_seconds: start,
                end_seconds: end,
                character_refs: ['Mara'],
                setting: 'Gate',
                blocking: 'Mara at the gate',
                action: `Unique action ${index}`,
                camera: 'Locked closeup',
                lighting: 'Daylight',
                sound: 'Wind',
                start_frame: `Start ${index}`,
                end_frame: `End ${index}`,
              })),
            },
          ],
        };
        const task = tasks.create('把剧情拆成可生成的分段剧本，详细写场景、角色和连续性。', [
          { kind: 'text.generate', title: 'Plan', input: { providerId: 'harness:codex' } },
          {
            kind: 'proposal.create_from_plan',
            title: 'Validate',
            input: { baseRevisionId: project.revisions.currentRevisionId(), autoApply: true },
          },
        ]);
        task.status = 'failed';
        task.steps[0]!.status = 'succeeded';
        task.steps[0]!.output = { text: JSON.stringify(plan) };
        task.steps[1]!.status = 'failed';
        task.steps[1]!.error =
          '当前 15 秒脚本在保留动作和完整对白后仍放不下，需要拆分脚本；不会加快语速或截断台词。';
        project.taskPersistence.saveTask(task);
        if (changed)
          await project.movies.createCharacter({
            name: 'New character',
            expectedRevisionId: project.revisions.currentRevisionId(),
            authorId: 'test',
          });
        await server.close();
        server = new CoreServer();
        await send(server, 'project.open', { path: root });
        const codex = (
          server as unknown as { codex: { runTurn: (input: unknown) => Promise<unknown> } }
        ).codex;
        const run = vi
          .spyOn(codex, 'runTurn')
          .mockResolvedValue({ text: JSON.stringify({ summary: 'Replanned', actions: [] }) });
        const result = (await send(server, 'task.run', { taskId: task.id })) as { status: string };
        expect(result.status).toBe('succeeded');
        const reopened = (server as unknown as { project: ProjectStore }).project;
        const shots = (await reopened.movies.list('shot')).filter(
          (entity) => entity.type === 'shot',
        );
        expect(run).toHaveBeenCalledTimes(changed ? 1 : 0);
        expect(shots).toHaveLength(changed ? 0 : 2);
        if (!changed) {
          expect(shots.map((shot) => shot.order)).toEqual([0, 1]);
          expect(
            shots.flatMap((shot) => (shot.dialogue_lines ?? []).map((line) => line.text)),
          ).toEqual(text);
          expect(shots.flatMap((shot) => shot.camera_beats!.map((beat) => beat.action))).toEqual([
            'Unique action 0',
            'Unique action 1',
            'Unique action 2',
            'Unique action 3',
          ]);
          expect(
            shots.every(
              (shot) => shot.duration_us === 15_000_000 && shot.characters[0] === created.entity.id,
            ),
          ).toBe(true);
          expect(shots.every((shot) => shot.action !== 'All four actions')).toBe(true);
        }
      } finally {
        await server.close();
      }
    },
  );
});
