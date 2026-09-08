import type { CameraBeat, Shot } from '@openmovie/movie-ir';

type DialogueShot = Pick<Shot, 'dialogue' | 'dialogue_lines' | 'duration_us' | 'characters'> &
  Pick<Partial<Shot>, 'camera_beats'>;

class DialogueCapacityError extends Error {
  constructor(
    readonly minimums: number[],
    readonly assignments: number[],
    duration: number,
  ) {
    super(
      `当前 ${duration} 秒脚本在保留动作和完整对白后仍放不下，需要拆分脚本；不会加快语速或截断台词。`,
    );
  }
}

// Split only newly authored scripts, at existing camera cuts. All action beats
// and spoken lines remain in order and occur exactly once across the result.
export function splitDialogueCameraPlan<T extends DialogueShot>(source: T): T[] {
  try {
    return [fitDialogueCameraPlan(source)];
  } catch (error) {
    if (!(error instanceof DialogueCapacityError)) throw error;
    const beats = source.camera_beats!;
    const lines = [...source.dialogue_lines!].sort((a, b) => a.start_us - b.start_us);
    const duration = source.duration_us / 1e6;
    const partitions: number[][][] = [];
    // At most four beats: enumerate the eight possible cut partitions, choosing
    // the fewest output segments, then balanced action/speech loads.
    for (let mask = 0; mask < 1 << (beats.length - 1); mask++) {
      const groups: number[][] = [[]];
      for (let index = 0; index < beats.length; index++) {
        if (index > 0 && mask & (1 << (index - 1))) groups.push([]);
        groups.at(-1)!.push(index);
      }
      if (
        groups.every(
          (group) => group.reduce((sum, index) => sum + error.minimums[index]!, 0) <= duration,
        )
      )
        partitions.push(groups);
    }
    const imbalance = (groups: number[][]) =>
      groups.reduce(
        (sum, group) =>
          sum + group.reduce((value, index) => value + error.minimums[index]!, 0) ** 2,
        0,
      );
    partitions.sort((a, b) => a.length - b.length || imbalance(a) - imbalance(b));
    const groups = partitions[0];
    if (!groups)
      throw new Error(
        '单个摄影镜头内的对白已超过 15 秒，无法仅靠移动切镜点自动拆分；需要重新编写该句的停顿与镜头编排。',
        { cause: error },
      );
    return groups.map((group) => {
      const segment = structuredClone(source);
      const minimum = group.reduce((sum, index) => sum + error.minimums[index]!, 0);
      const authored = group.reduce(
        (sum, index) => sum + beats[index]!.end_seconds - beats[index]!.start_seconds,
        0,
      );
      let cursor = 0;
      segment.camera_beats = group.map((index, position) => {
        const beat = structuredClone(beats[index]!);
        const length =
          error.minimums[index]! +
          ((duration - minimum) * (beat.end_seconds - beat.start_seconds)) / authored;
        beat.start_seconds = cursor;
        beat.end_seconds =
          position === group.length - 1 ? duration : Math.round((cursor + length) * 1000) / 1000;
        cursor = beat.end_seconds;
        return beat;
      });
      const cursors = segment.camera_beats.map((beat) => beat.start_seconds + 0.15);
      segment.dialogue_lines = lines.flatMap((line, index) => {
        const position = group.indexOf(error.assignments[index]!);
        if (position < 0) return [];
        const start = cursors[position]!;
        const end = start + speechSeconds(line.text);
        cursors[position] = end + 0.35;
        return [{ ...line, start_us: Math.round(start * 1e6), end_us: Math.round(end * 1e6) }];
      });
      segment.dialogue = null;
      segment.characters = [
        ...new Set(segment.camera_beats.flatMap((beat) => beat.character_refs)),
      ];
      segment.dialogue_lines = scheduledDialogue(segment);
      return segment;
    });
  }
}

function speechSeconds(text: string): number {
  const cjkPattern = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
  const cjk = [...text.matchAll(cjkPattern)].length;
  const words = text.replace(cjkPattern, ' ').match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
  return Math.ceil((cjk / 4 + words / 2.5 + 0.6) * 10) / 10;
}

// Planning only: commit these cut points together with the script, before any
// storyboard exists. Never silently retime video against an already-made board.
export function fitDialogueCameraPlan<T extends DialogueShot>(source: T): T {
  const shot = structuredClone(source);
  const beats = shot.camera_beats;
  if (!beats?.length || !shot.dialogue_lines?.length) return shot;
  validateCameraBeats(beats, shot.characters, shot.duration_us / 1_000_000);
  try {
    shot.dialogue_lines = scheduledDialogue(shot);
    return shot;
  } catch {
    // Try one bounded deterministic timing repair, not another model call.
  }
  const lines = [...shot.dialogue_lines].sort((a, b) => a.start_us - b.start_us);
  if (lines.some((line) => !shot.characters.includes(line.speaker))) {
    throw new Error('对白角色不在当前镜头角色名单中，请先修正分段脚本。');
  }
  const assignments: number[] = [];
  let previousBeat = 0;
  for (const line of lines) {
    // A line starting just before a cut often belongs to the following closeup.
    // Prefer the visible speaking shot with the most authored interval overlap.
    const candidates = beats
      .flatMap((beat, index) => {
        const overlap =
          Math.min(beat.end_seconds, line.end_us / 1e6) -
          Math.max(beat.start_seconds, line.start_us / 1e6);
        return index >= previousBeat && beat.character_refs.includes(line.speaker) && overlap > 0
          ? [{ index, overlap }]
          : [];
      })
      .sort((a, b) => b.overlap - a.overlap || a.index - b.index);
    const chosen = candidates[0];
    if (!chosen)
      throw new Error(`对白“${line.text}”没有对应的可见说话镜头，请调整脚本中的说话人或镜头编排。`);
    assignments.push(chosen.index);
    previousBeat = chosen.index;
  }
  const minimums = beats.map((beat, index) => {
    const assigned = lines.filter((_, lineIndex) => assignments[lineIndex] === index);
    // Keep at least two seconds (or the authored shorter duration) for silent
    // action. Speech gets breathing space; no words, actions or cuts are deleted.
    return Math.max(
      Math.min(2, beat.end_seconds - beat.start_seconds),
      assigned.length
        ? assigned.reduce((sum, line) => sum + speechSeconds(line.text), 0) +
            (assigned.length - 1) * 0.35 +
            0.55
        : 0,
    );
  });
  const duration = shot.duration_us / 1e6;
  if (minimums.reduce((a, b) => a + b, 0) > duration) {
    throw new DialogueCapacityError(minimums, assignments, duration);
  }
  const lengths = beats.map((beat, index) =>
    Math.max(minimums[index]!, beat.end_seconds - beat.start_seconds),
  );
  const excess = lengths.reduce((a, b) => a + b, 0) - duration;
  const slack = lengths.reduce((sum, length, index) => sum + length - minimums[index]!, 0);
  let cursor = 0;
  beats.forEach((beat, index) => {
    const length =
      lengths[index]! - (slack > 0 ? (excess * (lengths[index]! - minimums[index]!)) / slack : 0);
    beat.start_seconds = cursor;
    beat.end_seconds =
      index === beats.length - 1 ? duration : Math.round((cursor + length) * 1e3) / 1e3;
    cursor = beat.end_seconds;
  });
  const cursors = beats.map((beat) => beat.start_seconds + 0.15);
  shot.dialogue_lines = lines.map((line, index) => {
    const beatIndex = assignments[index]!;
    const start = cursors[beatIndex]!;
    const end = start + speechSeconds(line.text);
    cursors[beatIndex] = end + 0.35;
    return { ...line, start_us: Math.round(start * 1e6), end_us: Math.round(end * 1e6) };
  });
  shot.dialogue_lines = scheduledDialogue(shot);
  return shot;
}

export const cameraPlanInstruction = `Every new shot.create must include camera_beats: 2–4 chronological camera shots (one is allowed for an intentional uninterrupted take). Each contains start_seconds, end_seconds, character_refs, setting, blocking, action, camera, lighting, sound, start_frame and end_frame. Cover exactly 0–15 seconds without gaps or overlaps. Allocate time by action and dialogue, NOT equal four-second blocks. Use English in all camera_beats prose; use exact canonical character names in character_refs and whenever describing a person. Do not put any dialogue text in camera_beats; keep it exclusively in dialogue_lines. Name the SINGLE physical place visible now in setting, not a list of possible locations. For each beat specify which character is visible, their distinct position, one achievable principal action, the other characters' reactions and an explicit camera setup. Each beat is one continuous camera shot; boundaries are deliberate cuts. Keep the same person to one physical instance per frame. Fit every full dialogue line inside ONE beat where its speaker is visible; hold a readable view of that speaker, avoid combat, fast movement or cuts during speech. Reserve unhurried speech time (about 4 Chinese characters or 2.5 English words per second plus breathing space), with quiet time at the end. If action and dialogue cannot fit, add another 15-second shot rather than rushing, dropping lines or packing in more cuts. Keep global style fields and voice descriptions in concise English for model use; voice_language must be a language name only, with timbre/emotion in voice_description.`;

export function dialogueLanguage(text: string, declared = ''): string {
  // Old projects sometimes stored language, timbre and performance in one field.
  const language = declared.split(/[;；。\n]/u)[0]?.trim() ?? '';
  if (/粤语|cantonese/i.test(language)) return 'Cantonese';
  if (/普通话|中文|汉语|mandarin|chinese|^zh(?:-|$)/i.test(language)) return 'Mandarin Chinese';
  if (/日语|japanese|^ja(?:-|$)/i.test(language)) return 'Japanese';
  if (/韩语|korean|^ko(?:-|$)/i.test(language)) return 'Korean';
  if (/英语|english|^en(?:-|$)/i.test(language)) return 'English';
  if (/^[A-Za-z][A-Za-z -]{1,35}$/.test(language)) return language;
  if (/[\u3040-\u30ff]/.test(text)) return 'Japanese';
  if (/[\uac00-\ud7af]/.test(text)) return 'Korean';
  if (/[\u3400-\u9fff]/.test(text)) return 'Mandarin Chinese';
  return 'English';
}

export function validateCameraBeats(
  beats: CameraBeat[],
  characters: string[],
  duration = 15,
): void {
  if (!beats.length || beats.length > 4) throw new Error('镜头编排需要 1–4 个连续摄影镜头。');
  let cursor = 0;
  for (const [index, beat] of beats.entries()) {
    if (
      Math.abs(beat.start_seconds - cursor) > 0.001 ||
      beat.end_seconds <= beat.start_seconds ||
      beat.end_seconds > duration
    ) {
      throw new Error(
        `摄影镜头 ${index + 1} 的时间有空缺、重叠或越界；必须连续覆盖 0–${duration} 秒。`,
      );
    }
    if (
      new Set(beat.character_refs).size !== beat.character_refs.length ||
      beat.character_refs.some((id) => !characters.includes(id))
    ) {
      throw new Error(`摄影镜头 ${index + 1} 的可见角色必须属于当前镜头且不能重复。`);
    }
    cursor = beat.end_seconds;
  }
  if (Math.abs(cursor - duration) > 0.001)
    throw new Error(`摄影镜头编排必须覆盖完整的 ${duration} 秒。`);
}

export function shotCameraBeats(shot: Shot): CameraBeat[] {
  if (shot.camera_beats?.length) {
    validateCameraBeats(shot.camera_beats, shot.characters, shot.duration_us / 1_000_000);
    return shot.camera_beats;
  }
  // Legacy projects remain readable. Do not fabricate cuts by splitting prose
  // on punctuation or pretend an old board has a known timed camera plan.
  return [
    {
      start_seconds: 0,
      end_seconds: shot.duration_us / 1_000_000,
      character_refs: shot.characters,
      setting: '',
      blocking: shot.composition ?? '',
      action: shot.action || shot.visual_description || shot.prompt_bundle.final_prompt,
      camera: [shot.camera.framing, shot.camera.lens, shot.camera.movement]
        .filter(Boolean)
        .join('; '),
      lighting: shot.lighting ?? '',
      sound: shot.audio_description ?? '',
      start_frame: '',
      end_frame: '',
    },
  ];
}

// A pacing heuristic, not speech recognition. Keep every word; never accelerate a
// long line to squeeze it into a short authored window.
export function scheduledDialogue(shot: DialogueShot) {
  const duration = shot.duration_us / 1_000_000;
  const lines = shot.dialogue_lines?.length
    ? shot.dialogue_lines
    : shot.dialogue
      ? [
          {
            ...shot.dialogue,
            start_us: 0,
            end_us: Math.min(5, duration) * 1_000_000,
            voice_description: '',
          },
        ]
      : [];
  const planned = [...lines]
    .sort((a, b) => a.start_us - b.start_us)
    .map((line) => {
      if (!shot.characters.includes(line.speaker)) {
        throw new Error(`对白角色不在当前镜头角色名单中：${line.speaker}。请先修正分段脚本。`);
      }
      const minimum = speechSeconds(line.text);
      return {
        line,
        minimum,
        length: Math.max(minimum, (line.end_us - line.start_us) / 1_000_000),
      };
    });
  const gap = 0.35;
  const available = duration - 0.4;
  const total = (length: (item: (typeof planned)[number]) => number) =>
    planned.reduce((sum, item) => sum + length(item), 0) + Math.max(0, planned.length - 1) * gap;
  if (total((item) => item.minimum) > available) {
    throw new Error(
      `当前 ${duration} 秒镜头的对白过长，无法以清晰语速完整说完。请缩短对白或拆分镜头；不会截断台词或提交付费视频请求。`,
    );
  }
  if (total((item) => item.length) > available) {
    for (const item of planned) item.length = item.minimum;
  }
  if (shot.camera_beats?.length) {
    validateCameraBeats(shot.camera_beats, shot.characters, duration);
    let cursor = 0;
    return planned.map(({ line, minimum }) => {
      // Retain authored cut points. Find the speaking beat, move only the line
      // within it; never spill speech across a cut or invent an offscreen speaker.
      const beat = shot.camera_beats!.find(
        (item) =>
          line.start_us / 1_000_000 >= item.start_seconds &&
          line.start_us / 1_000_000 < item.end_seconds,
      );
      if (!beat || !beat.character_refs.includes(line.speaker))
        throw new Error('对白开始时说话人不在对应摄影镜头中，请修正镜头编排。');
      const endLimit = Math.min(beat.end_seconds - 0.2, duration - 0.4);
      const start = Math.max(
        cursor,
        beat.start_seconds + 0.15,
        Math.min(line.start_us / 1_000_000, endLimit - minimum),
      );
      const end = Math.max(start + minimum, Math.min(line.end_us / 1_000_000, endLimit));
      if (end > endLimit + 0.001)
        throw new Error(
          '对白无法在对应摄影镜头内清晰说完。请延长该摄影镜头或拆分脚本；不会跨切镜硬塞或截断台词。',
        );
      cursor = end + gap;
      return {
        ...line,
        start_us: Math.round(start * 1_000_000),
        end_us: Math.round(end * 1_000_000),
      };
    });
  }
  let cursor = 0;
  return planned.map((item, index) => {
    const remaining =
      planned.slice(index).reduce((sum, next) => sum + next.length, 0) +
      (planned.length - index - 1) * gap;
    const start = Math.max(cursor, Math.min(item.line.start_us / 1_000_000, available - remaining));
    const end = start + item.length;
    cursor = end + gap;
    return {
      ...item.line,
      start_us: Math.round(start * 1_000_000),
      end_us: Math.round(end * 1_000_000),
    };
  });
}

export function canShareStoryboardHandoff(previous: Shot | undefined, current: Shot): boolean {
  return Boolean(
    previous &&
    previous.scene === current.scene &&
    previous.characters.length === current.characters.length &&
    previous.characters.every((id) => current.characters.includes(id)),
  );
}

export const singleIdentityInstruction =
  'Each character sheet is multiple views of ONE person, not a group: front, side, back and expression panels all describe the same identity. In any simultaneous video frame, each named character has at most ONE physical instance. They may leave, be occluded and re-enter, and recur across sequential storyboard panels; never create clones, doubles or an extra person for another view. Never merge one character’s face, hair or costume with another’s.';
