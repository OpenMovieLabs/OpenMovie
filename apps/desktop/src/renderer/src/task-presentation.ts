import type { Task } from '@openmovie/contracts';

import type { UiLocale } from './i18n.js';

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function summaryFromText(value: string): string {
  const trimmed = value.trim();
  const candidates = [trimmed, ...extractJsonObjects(trimmed)];
  let summary: string | undefined;
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      const parsed = record(JSON.parse(candidate));
      if (typeof parsed?.summary === 'string' && parsed.summary.trim()) {
        summary = parsed.summary.trim();
      }
    } catch {
      // A normal conversational response is not JSON.
    }
  }
  return summary ?? trimmed;
}

function extractJsonObjects(text: string): string[] {
  const objects: string[] = [];
  let start = -1;
  let depth = 0;
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') quoted = false;
      continue;
    }
    if (character === '"') quoted = true;
    else if (character === '{') {
      if (depth === 0) start = index;
      depth += 1;
    } else if (character === '}' && depth > 0) {
      depth -= 1;
      if (depth === 0 && start >= 0) objects.push(text.slice(start, index + 1));
    }
  }
  return objects;
}

export function taskErrorSummary(
  error: string | undefined,
  locale: UiLocale,
  task?: Pick<Task, 'steps'>,
): string {
  if (error?.includes('H3 skill') || error?.includes('H3 官方提示词')) {
    return locale === 'zh-CN'
      ? '官方 H3 提示词改写未通过检查，该镜头尚未提交视频生成。请查看技术详情后重试。'
      : 'The official H3 prompt rewrite did not pass validation. This shot was not submitted; inspect the details and retry.';
  }
  const isImageTimeout =
    error?.includes('Codex image generation made no progress for 5 minutes') ||
    (error?.includes('Codex call exceeded its 5-minute limit') &&
      task?.steps.some((step) => step.kind === 'image.generate'));
  if (isImageTimeout) {
    return locale === 'zh-CN'
      ? '当前图片生成连续 5 分钟没有取得进展，已停止本张生成。你可以重试本张或继续生成剩余资源。'
      : 'This image made no progress for 5 minutes, so only this generation was stopped. Retry it or continue generating the remaining resources.';
  }
  if (error?.includes('Codex call exceeded its 5-minute limit')) {
    return locale === 'zh-CN'
      ? '本次 Codex 调用已达到 5 分钟上限并自动停止。你可以缩小任务范围后重试。'
      : 'This Codex call reached the 5-minute limit and was stopped. Narrow the task and try again.';
  }
  const isCodexSandboxMismatch =
    error?.includes('unknown variant `readOnly`') || error?.includes('expected one of `read-only`');
  if (isCodexSandboxMismatch) {
    return locale === 'zh-CN'
      ? '本地 Codex 的协议参数不兼容。OpenMovie 已修复该问题，请重新发送任务。'
      : 'The local Codex protocol parameters were incompatible. OpenMovie has fixed this; resend the task.';
  }
  return locale === 'zh-CN'
    ? '任务没有完成。你可以检查模型设置后重新发送。'
    : 'The task did not complete. Check the model settings and try again.';
}

export function taskSkillActivity(
  step: Task['steps'][number],
  locale: UiLocale,
): string | undefined {
  return step.kind === 'video.generate' &&
    step.status === 'running' &&
    record(step.output)?.phase === 'h3.prompt-writing'
    ? locale === 'zh-CN'
      ? '官方 H3 Skill 正在编写提示词…'
      : 'Official H3 skill is writing the prompt…'
    : undefined;
}

export function taskResponseText(task: Task, locale: UiLocale): string | undefined {
  if (task.status !== 'succeeded') return undefined;

  const proposalOutput = record(
    task.steps.find((step) => step.kind === 'proposal.create_from_plan')?.output,
  );
  if (typeof proposalOutput?.summary === 'string' && proposalOutput.summary.trim()) {
    return summaryFromText(proposalOutput.summary);
  }

  const generatedText = record(
    task.steps.find((step) => step.kind === 'text.generate')?.output,
  )?.text;
  if (typeof generatedText === 'string' && generatedText.trim()) {
    return summaryFromText(generatedText);
  }

  const imageSteps = task.steps.filter((step) => step.kind === 'image.generate');
  if (imageSteps.length > 0) {
    return locale === 'zh-CN'
      ? `${imageSteps.length} 张图片已生成，并已保存到右侧资源区。`
      : `${imageSteps.length} image${imageSteps.length === 1 ? '' : 's'} ${
          imageSteps.length === 1 ? 'is' : 'are'
        } ready and saved in Resources on the right.`;
  }
  const videoSteps = task.steps.filter((step) => step.kind === 'video.generate');
  if (videoSteps.length > 0) {
    return locale === 'zh-CN'
      ? `${videoSteps.length} 段镜头视频已生成，并已保存到右侧资源区。`
      : `${videoSteps.length} shot video${videoSteps.length === 1 ? '' : 's'} ${videoSteps.length === 1 ? 'is' : 'are'} ready and saved in Resources on the right.`;
  }
  if (task.steps.some((step) => step.kind === 'media.analyze')) {
    return locale === 'zh-CN' ? '媒体分析已完成。' : 'Media analysis is complete.';
  }
  if (task.steps.some((step) => step.kind === 'timeline.render')) {
    return locale === 'zh-CN' ? '成片已渲染完成。' : 'The current cut has finished rendering.';
  }
  return locale === 'zh-CN' ? '任务已完成。' : 'The task is complete.';
}

export function visibleExecutionSteps(task: Task): Task['steps'] {
  return task.steps.filter(
    (step) => step.kind !== 'text.generate' && step.kind !== 'proposal.create_from_plan',
  );
}

export function completedVideoGenerationCount(task: Pick<Task, 'steps'>): number {
  return task.steps.filter((step) => step.kind === 'video.generate' && step.status === 'succeeded')
    .length;
}

export function taskElapsedText(
  task: Pick<Task, 'status' | 'createdAt' | 'updatedAt'>,
  nowMs = Date.now(),
): string {
  const startMs = Date.parse(task.createdAt);
  const active =
    task.status === 'queued' || task.status === 'planning' || task.status === 'running';
  const endMs = active ? nowMs : Date.parse(task.updatedAt);
  const totalSeconds = Math.max(0, Math.floor((endMs - startMs) / 1_000));
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${String(hours)}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
    : `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
