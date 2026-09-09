import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { projectSummarySchema, takeRecordSchema, taskSchema } from '@openmovie/contracts';
import { CoreServer } from './server.js';
import { h3SkillRevision } from './h3-prompt-skill.js';
import type { TaskEngine } from '@openmovie/task-engine';

describe('H3 skill video pipeline (mock providers only)', () => {
  it.each([false, true])(
    'validates before submission and caches rewrites; invalid=%s',
    async (invalid) => {
      const parent = await mkdtemp(join(tmpdir(), 'openmovie-h3-pipeline-'));
      const server = new CoreServer();
      const internals = server as unknown as {
        tasks: TaskEngine;
        codex: { runTurn: (input: Record<string, unknown>) => Promise<Record<string, unknown>> };
        providers: {
          get: (id: string) => {
            submitVideo: (input: Record<string, unknown>) => Promise<unknown>;
          };
        };
      };
      let sequence = 0;
      const send = async (method: string, params: Record<string, unknown> = {}) => {
        const response = await server.handle({ id: `h3-${sequence++}`, method, params });
        if (!response.ok) throw new Error(response.error.message);
        return response.result;
      };
      let rewrittenPrompt = '';
      let baselinePrompt = '';
      const rewrite = vi.spyOn(internals.codex, 'runTurn').mockImplementation((input) => {
        const instructions = String(input.text);
        expect(instructions).toContain('name: h3-prompt-writing');
        expect(input).toMatchObject({ model: 'gpt-5.6-luna', effort: 'none', timeoutMs: 300_000 });
        const baseline =
          instructions.split('<authored_brief>')[1]?.split('</authored_brief>')[0] ?? '';
        baselinePrompt = baseline.trim();
        const description =
          baseline.split('detailed_description:')[1]?.split('overall_soundscape:')[0] ?? '';
        rewrittenPrompt = `integrated_multimodal_description:\n${description}\noverall_soundscape:\nWind.\nnon_diegetic_music:\nN/A`;
        if (invalid) rewrittenPrompt = rewrittenPrompt.replace('[Shot 1]', '[Shot 9]');
        return Promise.resolve({
          text: JSON.stringify({ prompt: rewrittenPrompt }),
          status: 'completed',
        });
      });
      const submit = vi.spyOn(internals.providers.get('fake'), 'submitVideo');
      if (!invalid) submit.mockRejectedValueOnce(new Error('Mock submission transport failure'));
      try {
        const summary = projectSummarySchema.parse(
          await send('project.create', {
            path: join(parent, 'movie'),
            title: 'Synthetic H3 fixture',
          }),
        );
        const scene = (await send('movie.scene_create', {
          title: 'Empty gate',
          expectedRevisionId: summary.currentRevisionId,
          authorId: 'test',
        })) as { entity: { id: string }; revision: { id: string } };
        const shot = (await send('movie.shot_create', {
          sceneId: scene.entity.id,
          durationUs: 15_000_000,
          expectedRevisionId: scene.revision.id,
          authorId: 'test',
        })) as { entity: { id: string } };
        const task = taskSchema.parse(
          await send('task.create', {
            goal: 'Generate this fixture video',
            plannerProviderId: 'harness:codex',
            plannerModel: 'gpt-5.6-luna',
            requiresApproval: false,
            targetShotId: shot.entity.id,
            mediaKind: 'video',
            mediaProviderId: 'fake',
            mediaModel: 'minimax/h3',
          }),
        );
        expect(task.steps[0]?.input.promptPlannerProviderId).toBe('harness:codex');
        const failed = taskSchema.parse(await send('task.run', { taskId: task.id }));
        expect(failed.status).toBe('failed');
        expect(rewrite).toHaveBeenCalledOnce();
        if (invalid) {
          expect(submit).not.toHaveBeenCalled();
          expect(JSON.stringify(failed)).toContain('切镜');
          expect(failed.steps[0]?.output).toMatchObject({
            phase: 'h3.validation-failed',
            promptDiagnostic: { candidate: rewrittenPrompt },
          });
        } else {
          expect(submit).toHaveBeenCalledOnce();
          const completed = taskSchema.parse(await send('task.run', { taskId: task.id }));
          expect(completed.status, JSON.stringify(completed)).toBe('succeeded');
          expect(rewrite).toHaveBeenCalledOnce();
          expect(submit).toHaveBeenCalledTimes(2);
          expect(submit.mock.calls[1]?.[0]).toMatchObject({
            prompt: rewrittenPrompt,
            durationSeconds: 15,
            aspectRatio: '16:9',
            promptOptimization: 'raw',
            model: 'minimax/h3',
          });
          const takes = takeRecordSchema
            .array()
            .parse(await send('take.list', { shotId: shot.entity.id }));
          expect(takes[0]?.generation).toMatchObject({
            prompt: rewrittenPrompt,
            promptSkill: {
              name: 'h3-prompt-writing',
              revision: h3SkillRevision,
              mode: 'T2VA',
              status: 'completed',
            },
          });
          // Simulate a persisted pre-fix validation failure. Its original brief
          // is unchanged, so local final-boundary repair must avoid another LLM call.
          const recovered = internals.tasks.create(
            task.goal,
            [
              {
                kind: 'video.generate',
                title: 'Recover fixture',
                input: task.steps[0]!.input,
                output: {
                  phase: 'h3.validation-failed',
                  promptDiagnostic: {
                    baseline: baselinePrompt,
                    candidate: rewrittenPrompt.replace('Continue until 00:15.000.', ''),
                  },
                },
              },
            ],
            { requiresApproval: false },
          );
          const resumed = taskSchema.parse(await send('task.run', { taskId: recovered.id }));
          expect(resumed.status, JSON.stringify(resumed)).toBe('succeeded');
          expect(rewrite).toHaveBeenCalledOnce();
          expect(submit).toHaveBeenCalledTimes(3);
          expect(String(submit.mock.calls[2]?.[0]?.prompt)).toContain(
            'The sequence ends at 00:15.000.',
          );
        }
      } finally {
        await server.close();
        vi.restoreAllMocks();
      }
    },
  );
});
