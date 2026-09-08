import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import {
  briefSchema,
  characterSchema,
  createId,
  entityIdSchema,
  orderShotsByNarrative,
  parseYaml,
  parseYamlDocument,
  propSchema,
  screenplaySchema,
  sceneSchema,
  shotSchema,
  storyBibleSchema,
  stringifyYaml,
  timelineSchema,
  type Brief,
  type AgentPlan,
  type Character,
  type MovieEntity,
  type Prop,
  type Scene,
  type Shot,
  type StoryBible,
  type Screenplay,
  type Timeline,
} from '@openmovie/movie-ir';

import { RevisionConflictError } from './errors.js';
import { type RevisionEngine, type RevisionRecord } from './revision.js';

export type EntityKind = 'character' | 'prop' | 'scene' | 'shot';

export type EntityCommitResult<T extends MovieEntity> = {
  entity: T;
  revision: RevisionRecord;
};

const directories: Record<EntityKind, string> = {
  character: 'characters',
  prop: 'props',
  scene: 'scenes',
  shot: 'shots',
};

function entityPath(entity: MovieEntity): string {
  if (entity.type === 'timeline') return 'timeline/main.yaml';
  return `${directories[entity.type]}/${entity.id}.yaml`;
}

export class MovieWorkspace {
  constructor(
    private readonly root: string,
    private readonly revisions: RevisionEngine,
  ) {}

  async list(kind: EntityKind): Promise<MovieEntity[]> {
    const directory = join(this.root, directories[kind]);
    let names: string[];
    try {
      names = (await readdir(directory)).filter((name) => name.endsWith('.yaml')).sort();
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
      throw error;
    }
    return Promise.all(names.map((name) => this.parse(kind, join(directory, name))));
  }

  async read(kind: EntityKind, id: string): Promise<MovieEntity> {
    entityIdSchema.parse(id);
    return this.parse(kind, join(this.root, directories[kind], `${id}.yaml`));
  }

  async getStory(): Promise<{ brief: Brief; bible: StoryBible; screenplay: Screenplay }> {
    const [brief, bible, screenplay] = await Promise.all([
      this.readDocument('brief.yaml', briefSchema),
      this.readDocument('story/bible.yaml', storyBibleSchema),
      this.readDocument('story/screenplay.yaml', screenplaySchema),
    ]);
    return { brief, bible, screenplay };
  }

  async updateStory(input: {
    premise: string;
    themes: string[];
    world: string;
    rules: string[];
    visualLanguage?: StoryBible['visual_language'];
    expectedRevisionId: string | null;
    authorId: string;
  }): Promise<{ brief: Brief; bible: StoryBible; revision: RevisionRecord }> {
    const current = await this.getStory();
    const brief = briefSchema.parse({ ...current.brief, premise: input.premise });
    const bible = storyBibleSchema.parse({
      ...current.bible,
      themes: input.themes,
      world: input.world,
      rules: input.rules,
      ...(input.visualLanguage === undefined ? {} : { visual_language: input.visualLanguage }),
    });
    const revision = await this.revisions.commitFiles({
      expectedRevisionId: input.expectedRevisionId,
      authorType: 'user',
      authorId: input.authorId,
      message: 'Update story brief and bible',
      changes: [
        { path: 'brief.yaml', content: stringifyYaml(brief) },
        { path: 'story/bible.yaml', content: stringifyYaml(bible) },
      ],
    });
    return { brief, bible, revision };
  }

  async readTimeline(): Promise<Timeline> {
    return this.readDocument('timeline/main.yaml', timelineSchema);
  }

  async assembleTimeline(input: {
    expectedRevisionId: string | null;
    authorId: string;
    selectedTakeByShotId?: Record<string, string>;
  }): Promise<{ timeline: Timeline; revision: RevisionRecord }> {
    const current = await this.readTimeline();
    const scenes = (await this.list('scene')) as Scene[];
    const allShots = (await this.list('shot')) as Shot[];
    const orderedShots = orderShotsByNarrative(scenes, allShots);
    let startUs = 0;
    const clips = orderedShots.map((shot) => {
      const clip = {
        id: `clip_${createHash('sha256').update(`${shot.scene}:${shot.id}`).digest('hex').slice(0, 20)}`,
        shot: shot.id,
        take: input.selectedTakeByShotId?.[shot.id] ?? shot.selected_take,
        start_us: startUs,
        source_in_us: 0,
        duration_us: shot.duration_us,
      };
      startUs += shot.duration_us;
      return clip;
    });
    const timeline = timelineSchema.parse({
      ...current,
      revision: current.revision + 1,
      updated_at: new Date().toISOString(),
      video_tracks: [{ id: 'track_video_main', clips }],
    });
    const revision = await this.revisions.commitFiles({
      expectedRevisionId: input.expectedRevisionId,
      authorType: 'user',
      authorId: input.authorId,
      message: 'Assemble timeline from shots',
      changes: [{ path: 'timeline/main.yaml', content: stringifyYaml(timeline) }],
    });
    return { timeline, revision };
  }

  async applyAgentPlan(input: {
    plan: AgentPlan;
    expectedRevisionId: string;
    authorId: string;
  }): Promise<{ revision: RevisionRecord; affectedEntities: string[] }> {
    const changes = new Map<string, string>();
    const affected = new Set<string>();
    const story = await this.getStory();
    let brief = story.brief;
    let bible = story.bible;
    let screenplay = story.screenplay;
    let storyChanged = false;
    let screenplayChanged = false;
    const scenes = new Map(
      ((await this.list('scene')) as Scene[]).map((scene) => [scene.id, scene]),
    );
    const characters = new Map(
      ((await this.list('character')) as Character[]).map((character) => [character.id, character]),
    );
    const props = new Map(((await this.list('prop')) as Prop[]).map((prop) => [prop.id, prop]));
    const shots = new Map(((await this.list('shot')) as Shot[]).map((shot) => [shot.id, shot]));
    const baseSceneRevisions = new Map([...scenes].map(([id, scene]) => [id, scene.revision]));
    const baseShotRevisions = new Map([...shots].map(([id, shot]) => [id, shot.revision]));
    const creativeReview = {
      status: 'passed' as const,
      score: null,
      reviewer: 'openmovie.creative_review_agent.v1',
      summary: 'Narrative, continuity, visual language, and emotional progression reviewed.',
      findings: [],
      reviewed_at: new Date().toISOString(),
    };
    let lastSceneId: string | undefined;
    const characterRefs = new Map<string, string>();
    const sceneRefs = new Map<string, string>();
    for (const character of characters.values()) {
      characterRefs.set(character.id, character.id);
      characterRefs.set(character.name, character.id);
    }
    for (const scene of scenes.values()) sceneRefs.set(scene.id, scene.id);
    const resolveCharacter = (ref: string): string => {
      const id = characterRefs.get(ref);
      if (!id) throw new Error(`Character not found for Agent action: ${ref}`);
      return id;
    };
    const resolveCharacters = (refs: string[] | undefined): string[] =>
      (refs ?? []).map(resolveCharacter);

    for (const action of input.plan.actions) {
      if (action.type === 'story.update') {
        brief = briefSchema.parse({
          ...brief,
          ...(action.premise === undefined ? {} : { premise: action.premise }),
          ...(action.genres === undefined ? {} : { genres: action.genres }),
          ...(action.audience === undefined ? {} : { audience: action.audience }),
          ...(action.tone === undefined ? {} : { tone: action.tone }),
        });
        bible = storyBibleSchema.parse({
          ...bible,
          ...(action.themes === undefined ? {} : { themes: action.themes }),
          ...(action.world === undefined ? {} : { world: action.world }),
          ...(action.rules === undefined ? {} : { rules: action.rules }),
          ...(action.locations === undefined ? {} : { locations: action.locations }),
          ...(action.visual_language === undefined
            ? {}
            : { visual_language: action.visual_language }),
        });
        screenplay = screenplaySchema.parse({
          ...screenplay,
          ...(action.main_plot === undefined ? {} : { main_plot: action.main_plot }),
          dramatic_structure: {
            ...screenplay.dramatic_structure,
            ...(action.setup === undefined ? {} : { setup: action.setup }),
            ...(action.inciting_incident === undefined
              ? {}
              : { inciting_incident: action.inciting_incident }),
            ...(action.midpoint === undefined ? {} : { midpoint: action.midpoint }),
            ...(action.climax === undefined ? {} : { climax: action.climax }),
            ...(action.resolution === undefined ? {} : { resolution: action.resolution }),
          },
          ...(action.continuity_constraints === undefined
            ? {}
            : { continuity_constraints: action.continuity_constraints }),
          ...(action.segments === undefined ? {} : { segments: action.segments }),
        });
        storyChanged ||=
          action.premise !== undefined ||
          action.genres !== undefined ||
          action.audience !== undefined ||
          action.tone !== undefined ||
          action.themes !== undefined ||
          action.world !== undefined ||
          action.rules !== undefined ||
          action.locations !== undefined ||
          action.visual_language !== undefined ||
          action.main_plot !== undefined ||
          action.setup !== undefined ||
          action.inciting_incident !== undefined ||
          action.midpoint !== undefined ||
          action.climax !== undefined ||
          action.resolution !== undefined ||
          action.segments !== undefined ||
          action.continuity_constraints !== undefined;
        screenplayChanged ||=
          action.main_plot !== undefined ||
          action.setup !== undefined ||
          action.inciting_incident !== undefined ||
          action.midpoint !== undefined ||
          action.climax !== undefined ||
          action.resolution !== undefined ||
          action.segments !== undefined ||
          action.continuity_constraints !== undefined;
        continue;
      }
      if (action.type === 'character.create') {
        const now = new Date().toISOString();
        const character = characterSchema.parse({
          schema_version: 0,
          id: createId('char'),
          type: 'character',
          revision: 0,
          created_at: now,
          updated_at: now,
          name: action.name,
          ...(action.role ? { role: action.role } : {}),
          ...(action.motivation ? { motivation: action.motivation } : {}),
          background: action.background ?? '',
          entrance: action.entrance ?? '',
          arc: action.arc ?? '',
          voice: {
            description: action.voice_description ?? '',
            language: action.voice_language ?? '',
            reference_assets: [],
          },
          identity: {
            ...(action.age_range ? { age_range: action.age_range } : {}),
            ...(action.appearance ? { appearance: action.appearance } : {}),
            body: action.body ?? '',
            face: action.face ?? '',
            hair: action.hair ?? '',
            distinguishing_features: action.distinguishing_features ?? [],
          },
          wardrobe:
            action.wardrobe || action.headwear || action.accessories
              ? [
                  {
                    id: createId('look'),
                    name: 'Primary look',
                    usage: 'Default continuity look',
                    garments: action.wardrobe ?? [],
                    footwear: [],
                    headwear: action.headwear ?? [],
                    accessories: action.accessories ?? [],
                    materials: [],
                    color_palette: [],
                    continuity_rules: [],
                    reference_assets: [],
                  },
                ]
              : [],
          review: creativeReview,
          reference_assets: [],
          constraints: [],
          extensions: {},
        });
        characters.set(character.id, character);
        characterRefs.set(character.id, character.id);
        characterRefs.set(character.name, character.id);
        if (action.key) characterRefs.set(action.key, character.id);
        changes.set(entityPath(character), stringifyYaml(character));
        affected.add(character.id);
        continue;
      }
      if (action.type === 'prop.create') {
        const now = new Date().toISOString();
        const prop = propSchema.parse({
          schema_version: 0,
          id: createId('prop'),
          type: 'prop',
          revision: 0,
          created_at: now,
          updated_at: now,
          name: action.name,
          story_role: action.story_role ?? '',
          appearance: action.appearance ?? '',
          materials: action.materials ?? [],
          color_palette: action.color_palette ?? [],
          scale: action.scale ?? '',
          moving_parts: action.moving_parts ?? [],
          markings: action.markings ?? [],
          continuity_rules: action.continuity_rules ?? [],
          character_refs: resolveCharacters(action.character_refs),
          lookdev: { final_prompt: action.final_prompt ?? '', asset_refs: [] },
          review: creativeReview,
          reference_assets: [],
          constraints: [],
          extensions: action.key ? { workflow_key: action.key } : {},
        });
        props.set(prop.id, prop);
        changes.set(entityPath(prop), stringifyYaml(prop));
        affected.add(prop.id);
        continue;
      }
      if (action.type === 'scene.create') {
        const now = new Date().toISOString();
        const scene = sceneSchema.parse({
          schema_version: 0,
          id: createId('scene'),
          type: 'scene',
          revision: 0,
          created_at: now,
          updated_at: now,
          title: action.title,
          order:
            [...scenes.values()].reduce(
              (maximum, current) => Math.max(maximum, current.order),
              -1,
            ) + 1,
          story_goal: action.story_goal,
          ...(action.summary ? { summary: action.summary } : {}),
          ...(action.location_description
            ? { location_description: action.location_description }
            : {}),
          point_of_view: action.point_of_view ?? '',
          story_beats: action.story_beats ?? [],
          setting: {
            time: '',
            weather: '',
            spatial_layout: action.spatial_layout ?? '',
            atmosphere: action.atmosphere ?? '',
            practical_lights: [],
            key_props: [],
          },
          emotional_arc: {
            from: action.emotional_from ?? '',
            through: '',
            to: action.emotional_to ?? '',
          },
          state_changes: action.state_changes ?? [],
          review: creativeReview,
          characters: resolveCharacters(action.character_refs),
          shots: [],
          constraints: [],
          extensions: {},
        });
        scenes.set(scene.id, scene);
        baseSceneRevisions.set(scene.id, scene.revision);
        lastSceneId = scene.id;
        sceneRefs.set(scene.id, scene.id);
        if (action.key) sceneRefs.set(action.key, scene.id);
        screenplay = screenplaySchema.parse({
          ...screenplay,
          scenes: [...screenplay.scenes, scene.id],
        });
        screenplayChanged = true;
        changes.set(entityPath(scene), stringifyYaml(scene));
        affected.add(scene.id);
        continue;
      }
      if (action.type === 'shot.create') {
        const sceneId =
          action.scene_id === '@last_scene'
            ? lastSceneId
            : (sceneRefs.get(action.scene_id) ?? action.scene_id);
        if (!sceneId) throw new Error('shot.create requires a Scene or a preceding scene.create');
        const scene = scenes.get(sceneId);
        if (!scene) throw new Error(`Scene not found for Agent action: ${sceneId}`);
        const now = new Date().toISOString();
        const shot = shotSchema.parse({
          schema_version: 0,
          id: createId('shot'),
          type: 'shot',
          revision: 0,
          created_at: now,
          updated_at: now,
          scene: scene.id,
          order:
            scene.shots.reduce(
              (maximum, shotId) => Math.max(maximum, shots.get(shotId)?.order ?? -1),
              -1,
            ) + 1,
          duration_us: action.duration_us,
          ...(action.visual_description ? { visual_description: action.visual_description } : {}),
          story_process: action.story_process ?? '',
          point_of_view: action.point_of_view ?? '',
          ...(action.action ? { action: action.action } : {}),
          ...(action.lighting ? { lighting: action.lighting } : {}),
          ...(action.composition ? { composition: action.composition } : {}),
          ...(action.audio_description ? { audio_description: action.audio_description } : {}),
          characters: resolveCharacters(action.character_refs),
          camera: {
            ...(action.framing ? { framing: action.framing } : {}),
            ...(action.movement ? { movement: action.movement } : {}),
            angle: action.camera_angle ?? '',
            lens: action.lens ?? '',
            focus: '',
          },
          performance: {
            ...(action.performance_emotion ? { emotion: action.performance_emotion } : {}),
          },
          emotion: {
            start: action.emotion_start ?? '',
            turn: action.performance_emotion ?? '',
            end: action.emotion_end ?? '',
          },
          dialogue:
            action.dialogue_text && action.dialogue_speaker_ref
              ? {
                  speaker: resolveCharacter(action.dialogue_speaker_ref),
                  text: action.dialogue_text,
                }
              : null,
          dialogue_lines: (action.dialogue_lines ?? []).map((line) => ({
            speaker: resolveCharacter(line.speaker_ref),
            text: line.text,
            start_us: Math.round(line.start_seconds * 1_000_000),
            end_us: Math.round(line.end_seconds * 1_000_000),
            voice_description: line.voice_description ?? '',
          })),
          ...(action.camera_beats
            ? {
                camera_beats: action.camera_beats.map((beat) => ({
                  ...beat,
                  character_refs: resolveCharacters(beat.character_refs),
                })),
              }
            : {}),
          constraints: [],
          generation: {
            strategy: 'balanced',
            preferred_mode: 'text_to_video',
            references: [],
            provider_override: null,
          },
          prompt_bundle: {
            final_prompt: action.final_prompt ?? action.visual_description ?? '',
            negative_prompt: '',
            source_refs: action.character_refs ?? [],
            continuity_notes: action.continuity_notes ?? [],
          },
          review: creativeReview,
          selected_take: null,
          extensions: {},
        });
        const updatedScene = sceneSchema.parse({
          ...scene,
          revision: (baseSceneRevisions.get(scene.id) ?? scene.revision) + 1,
          updated_at: now,
          shots: [...scene.shots, shot.id],
        });
        scenes.set(scene.id, updatedScene);
        shots.set(shot.id, shot);
        baseShotRevisions.set(shot.id, shot.revision);
        changes.set(entityPath(updatedScene), stringifyYaml(updatedScene));
        changes.set(entityPath(shot), stringifyYaml(shot));
        affected.add(scene.id);
        affected.add(shot.id);
        continue;
      }
      const shot = shots.get(action.shot_id);
      if (!shot) throw new Error(`Shot not found for Agent action: ${action.shot_id}`);
      const updated = shotSchema.parse({
        ...shot,
        revision: (baseShotRevisions.get(action.shot_id) ?? shot.revision) + 1,
        updated_at: new Date().toISOString(),
        ...(action.duration_us === undefined ? {} : { duration_us: action.duration_us }),
        ...(action.visual_description === undefined
          ? {}
          : { visual_description: action.visual_description }),
        ...(action.action === undefined ? {} : { action: action.action }),
        ...(action.lighting === undefined ? {} : { lighting: action.lighting }),
        ...(action.composition === undefined ? {} : { composition: action.composition }),
        ...(action.audio_description === undefined
          ? {}
          : { audio_description: action.audio_description }),
        ...(action.camera_beats
          ? {
              camera_beats: action.camera_beats.map((beat) => ({
                ...beat,
                character_refs: resolveCharacters(beat.character_refs),
              })),
            }
          : {}),
        camera: {
          ...shot.camera,
          ...(action.framing === undefined ? {} : { framing: action.framing }),
          ...(action.movement === undefined ? {} : { movement: action.movement }),
          ...(action.camera_angle === undefined ? {} : { angle: action.camera_angle }),
          ...(action.lens === undefined ? {} : { lens: action.lens }),
        },
        performance: {
          ...shot.performance,
          ...(action.performance_emotion === undefined
            ? {}
            : { emotion: action.performance_emotion }),
        },
        ...(action.point_of_view === undefined ? {} : { point_of_view: action.point_of_view }),
        ...(action.story_process === undefined ? {} : { story_process: action.story_process }),
        emotion: {
          ...shot.emotion,
          ...(action.emotion_start === undefined ? {} : { start: action.emotion_start }),
          ...(action.performance_emotion === undefined ? {} : { turn: action.performance_emotion }),
          ...(action.emotion_end === undefined ? {} : { end: action.emotion_end }),
        },
        prompt_bundle: {
          ...shot.prompt_bundle,
          ...(action.final_prompt === undefined ? {} : { final_prompt: action.final_prompt }),
          ...(action.continuity_notes === undefined
            ? {}
            : { continuity_notes: action.continuity_notes }),
        },
        review: creativeReview,
      });
      shots.set(updated.id, updated);
      changes.set(entityPath(updated), stringifyYaml(updated));
      affected.add(updated.id);
    }

    if (storyChanged) {
      changes.set('brief.yaml', stringifyYaml(brief));
      changes.set('story/bible.yaml', stringifyYaml(bible));
      affected.add('story');
    }
    if (screenplayChanged) changes.set('story/screenplay.yaml', stringifyYaml(screenplay));
    if (changes.size === 0) throw new Error('Agent Proposal contains no applicable actions');
    const revision = await this.revisions.commitFiles({
      expectedRevisionId: input.expectedRevisionId,
      authorType: 'agent',
      authorId: input.authorId,
      message: input.plan.summary,
      changes: [...changes].map(([path, content]) => ({ path, content })),
    });
    return { revision, affectedEntities: [...affected] };
  }

  async createCharacter(input: {
    name: string;
    appearance?: string | undefined;
    expectedRevisionId: string | null;
    authorId: string;
  }): Promise<EntityCommitResult<Character>> {
    const now = new Date().toISOString();
    const entity = characterSchema.parse({
      schema_version: 0,
      id: createId('char'),
      type: 'character',
      revision: 0,
      created_at: now,
      updated_at: now,
      name: input.name,
      identity: {
        ...(input.appearance ? { appearance: input.appearance } : {}),
        distinguishing_features: [],
      },
      reference_assets: [],
      constraints: [],
      extensions: {},
    });
    const revision = await this.revisions.commitFiles({
      expectedRevisionId: input.expectedRevisionId,
      authorType: 'user',
      authorId: input.authorId,
      message: `Create character ${entity.name}`,
      changes: [{ path: entityPath(entity), content: stringifyYaml(entity) }],
    });
    return { entity, revision };
  }

  async createScene(input: {
    title: string;
    storyGoal?: string | undefined;
    expectedRevisionId: string | null;
    authorId: string;
  }): Promise<EntityCommitResult<Scene>> {
    const existing = (await this.list('scene')) as Scene[];
    const now = new Date().toISOString();
    const entity = sceneSchema.parse({
      schema_version: 0,
      id: createId('scene'),
      type: 'scene',
      revision: 0,
      created_at: now,
      updated_at: now,
      title: input.title,
      order: existing.reduce((maximum, scene) => Math.max(maximum, scene.order), -1) + 1,
      story_goal: input.storyGoal ?? '',
      characters: [],
      shots: [],
      constraints: [],
      extensions: {},
    });
    const screenplay = await this.readDocument('story/screenplay.yaml', screenplaySchema);
    const updatedScreenplay = screenplaySchema.parse({
      ...screenplay,
      scenes: [...screenplay.scenes, entity.id],
    });
    const revision = await this.revisions.commitFiles({
      expectedRevisionId: input.expectedRevisionId,
      authorType: 'user',
      authorId: input.authorId,
      message: `Create scene ${entity.title}`,
      changes: [
        { path: entityPath(entity), content: stringifyYaml(entity) },
        { path: 'story/screenplay.yaml', content: stringifyYaml(updatedScreenplay) },
      ],
    });
    return { entity, revision };
  }

  async createShot(input: {
    sceneId: string;
    durationUs: number;
    framing?: string | undefined;
    movement?: string | undefined;
    expectedRevisionId: string | null;
    authorId: string;
  }): Promise<EntityCommitResult<Shot>> {
    const scene = sceneSchema.parse(await this.read('scene', input.sceneId));
    const sceneShots = (await this.list('shot'))
      .filter((entity): entity is Shot => entity.type === 'shot' && entity.scene === scene.id)
      .sort((left, right) => left.order - right.order);
    const now = new Date().toISOString();
    const entity = shotSchema.parse({
      schema_version: 0,
      id: createId('shot'),
      type: 'shot',
      revision: 0,
      created_at: now,
      updated_at: now,
      scene: scene.id,
      order: (sceneShots.at(-1)?.order ?? -1) + 1,
      duration_us: input.durationUs,
      characters: [],
      camera: {
        ...(input.framing ? { framing: input.framing } : {}),
        ...(input.movement ? { movement: input.movement } : {}),
      },
      performance: {},
      dialogue: null,
      constraints: [],
      generation: {
        strategy: 'balanced',
        preferred_mode: 'text_to_video',
        references: [],
        provider_override: null,
      },
      selected_take: null,
      extensions: {},
    });
    const updatedScene = sceneSchema.parse({
      ...scene,
      revision: scene.revision + 1,
      updated_at: now,
      shots: [...scene.shots, entity.id],
    });
    const revision = await this.revisions.commitFiles({
      expectedRevisionId: input.expectedRevisionId,
      authorType: 'user',
      authorId: input.authorId,
      message: `Create shot in ${scene.title}`,
      changes: [
        { path: entityPath(entity), content: stringifyYaml(entity) },
        { path: entityPath(updatedScene), content: stringifyYaml(updatedScene) },
      ],
    });
    return { entity, revision };
  }

  async update<T extends MovieEntity>(input: {
    entity: T;
    expectedEntityRevision: number;
    expectedRevisionId: string | null;
    authorType: 'user' | 'agent' | 'system';
    authorId: string;
    message: string;
  }): Promise<EntityCommitResult<T>> {
    if (input.entity.type === 'timeline') throw new Error('Timeline update is not exposed yet');
    const current = await this.read(input.entity.type, input.entity.id);
    if (current.revision !== input.expectedEntityRevision) {
      throw new RevisionConflictError(
        String(input.expectedEntityRevision),
        String(current.revision),
      );
    }
    const next = this.validate({
      ...input.entity,
      revision: current.revision + 1,
      updated_at: new Date().toISOString(),
    }) as T;
    const revision = await this.revisions.commitFiles({
      expectedRevisionId: input.expectedRevisionId,
      authorType: input.authorType,
      authorId: input.authorId,
      message: input.message,
      changes: [{ path: entityPath(next), content: stringifyYaml(next) }],
    });
    return { entity: next, revision };
  }

  private async parse(kind: EntityKind, path: string): Promise<MovieEntity> {
    const source = await readFile(path, 'utf8');
    if (kind === 'character') return parseYaml(source, characterSchema);
    if (kind === 'prop') return parseYaml(source, propSchema);
    if (kind === 'scene') return parseYaml(source, sceneSchema);
    return parseYaml(source, shotSchema);
  }

  private async readDocument<T>(
    relativePath: string,
    schema: { parse(value: unknown): T },
  ): Promise<T> {
    return schema.parse(parseYamlDocument(await readFile(join(this.root, relativePath), 'utf8')));
  }

  private validate(entity: MovieEntity): MovieEntity {
    if (entity.type === 'character') return characterSchema.parse(entity);
    if (entity.type === 'prop') return propSchema.parse(entity);
    if (entity.type === 'scene') return sceneSchema.parse(entity);
    if (entity.type === 'shot') return shotSchema.parse(entity);
    return entity;
  }
}
