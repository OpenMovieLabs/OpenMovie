import { z } from 'zod';

export const SCHEMA_VERSION = 0 as const;

export const entityIdSchema = z
  .string()
  .regex(/^[a-z][a-z0-9_]{2,63}$/, 'ID must match ^[a-z][a-z0-9_]{2,63}$');
export const relativeProjectPathSchema = z
  .string()
  .min(1)
  .refine((value) => !value.startsWith('/') && !value.includes('\\'), 'Path must be POSIX relative')
  .refine(
    (value) => !value.split('/').some((part) => part === '..' || part === '.' || part === ''),
    'Path must not escape the project',
  );

const extensionsSchema = z.record(z.string(), z.unknown()).default({});
const frameRateSchema = z.object({
  numerator: z.number().int().positive(),
  denominator: z.number().int().positive(),
});

export const projectManifestSchema = z.object({
  schema_version: z.literal(SCHEMA_VERSION),
  project: z.object({
    id: entityIdSchema,
    title: z.string().trim().min(1).max(200),
    default_locale: z.string().min(2).max(35).default('en-US'),
    created_at: z.string().datetime(),
    updated_at: z.string().datetime().optional(),
  }),
  delivery: z.object({
    width: z.number().int().min(16).max(16_384),
    height: z.number().int().min(16).max(16_384),
    frame_rate: frameRateSchema,
    audio_sample_rate: z.number().int().positive(),
  }),
  entrypoints: z.object({
    brief: relativeProjectPathSchema,
    story_bible: relativeProjectPathSchema,
    screenplay: relativeProjectPathSchema,
    timeline: relativeProjectPathSchema,
    asset_manifest: relativeProjectPathSchema,
  }),
  policies: z.object({
    default_generation_strategy: z.enum(['fast', 'balanced', 'quality']).default('balanced'),
    protected_revision: entityIdSchema.nullable().default(null),
    monthly_budget_usd_micros: z.number().int().nonnegative().nullable().default(null),
    remote_media_policy: z.enum(['allow', 'confirm', 'deny']).default('confirm'),
  }),
  extensions: extensionsSchema,
});

export const briefSchema = z.object({
  schema_version: z.literal(SCHEMA_VERSION),
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(20_000).default(''),
  premise: z.string().max(20_000).default(''),
  genres: z.array(z.string()).default([]),
  audience: z.string().default(''),
  tone: z.array(z.string()).default([]),
  extensions: z.record(z.string(), z.unknown()).default({}),
});

export const visualLanguageSchema = z.object({
  style: z.string().min(1).max(5_000),
  color_palette: z.array(z.string().min(1).max(200)).min(1).max(20),
  camera_language: z.string().min(1).max(5_000),
  lighting_language: z.string().min(1).max(5_000),
  texture: z.string().min(1).max(5_000),
});

export const storyLocationSchema = z.object({
  id: entityIdSchema,
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2_000).default(''),
  spatial_layout: z.string().max(2_000).default(''),
  architecture: z.string().max(2_000).default(''),
  atmosphere: z.string().max(1_000).default(''),
  lighting: z.string().max(1_000).default(''),
  continuity_rules: z.array(z.string().max(300)).max(20).default([]),
  reference_assets: z.array(entityIdSchema).max(20).default([]),
});

export const storyBibleSchema = z.object({
  schema_version: z.literal(SCHEMA_VERSION),
  themes: z.array(z.string()).default([]),
  world: z.string().default(''),
  rules: z.array(z.string()).default([]),
  locations: z.array(storyLocationSchema).default([]),
  visual_language: z
    .object({
      style: z.string().default(''),
      color_palette: z.array(z.string()).default([]),
      camera_language: z.string().default(''),
      lighting_language: z.string().default(''),
      texture: z.string().default(''),
    })
    .default({
      style: '',
      color_palette: [],
      camera_language: '',
      lighting_language: '',
      texture: '',
    }),
  extensions: z.record(z.string(), z.unknown()).default({}),
});

export const screenplaySegmentSchema = z.object({
  id: entityIdSchema,
  title: z.string().trim().min(1),
  summary: z.string().default(''),
  scene_refs: z.array(entityIdSchema).default([]),
  setup_payoffs: z.array(z.string()).default([]),
  climax: z.string().default(''),
  state_changes: z.array(z.string()).default([]),
});

export const screenplaySchema = z.object({
  schema_version: z.literal(SCHEMA_VERSION),
  main_plot: z.string().default(''),
  dramatic_structure: z
    .object({
      setup: z.string().default(''),
      inciting_incident: z.string().default(''),
      midpoint: z.string().default(''),
      climax: z.string().default(''),
      resolution: z.string().default(''),
    })
    .default({
      setup: '',
      inciting_incident: '',
      midpoint: '',
      climax: '',
      resolution: '',
    }),
  segments: z.array(screenplaySegmentSchema).default([]),
  continuity_constraints: z.array(z.string()).default([]),
  scenes: z.array(entityIdSchema).default([]),
  extensions: z.record(z.string(), z.unknown()).default({}),
});

const reviewSchema = z
  .object({
    status: z
      .enum(['not_reviewed', 'reviewing', 'passed', 'needs_revision'])
      .default('not_reviewed'),
    score: z.number().min(0).max(1).nullable().default(null),
    reviewer: z.string().default(''),
    summary: z.string().default(''),
    findings: z.array(z.string()).default([]),
    reviewed_at: z.string().datetime().nullable().default(null),
  })
  .default({
    status: 'not_reviewed',
    score: null,
    reviewer: '',
    summary: '',
    findings: [],
    reviewed_at: null,
  });

const entityHeaderSchema = z.object({
  schema_version: z.literal(SCHEMA_VERSION),
  id: entityIdSchema,
  revision: z.number().int().nonnegative(),
  created_at: z.string().datetime().optional(),
  updated_at: z.string().datetime().optional(),
  extensions: extensionsSchema,
});

export const characterSchema = entityHeaderSchema.extend({
  type: z.literal('character'),
  name: z.string().trim().min(1),
  role: z.string().optional(),
  motivation: z.string().optional(),
  background: z.string().default(''),
  entrance: z.string().default(''),
  arc: z.string().default(''),
  voice: z
    .object({
      description: z.string().default(''),
      language: z.string().default(''),
      reference_assets: z.array(entityIdSchema).default([]),
    })
    .optional(),
  identity: z
    .object({
      age_range: z.string().optional(),
      appearance: z.string().optional(),
      body: z.string().default(''),
      face: z.string().default(''),
      hair: z.string().default(''),
      distinguishing_features: z.array(z.string()).default([]),
    })
    .default({ body: '', face: '', hair: '', distinguishing_features: [] }),
  wardrobe: z
    .array(
      z.object({
        id: entityIdSchema,
        name: z.string().trim().min(1),
        usage: z.string().default(''),
        garments: z.array(z.string()).default([]),
        footwear: z.array(z.string()).default([]),
        headwear: z.array(z.string()).default([]),
        accessories: z.array(z.string()).default([]),
        materials: z.array(z.string()).default([]),
        color_palette: z.array(z.string()).default([]),
        continuity_rules: z.array(z.string()).default([]),
        reference_assets: z.array(entityIdSchema).default([]),
      }),
    )
    .default([]),
  state_changes: z
    .array(
      z.object({
        segment: entityIdSchema,
        physical: z.string().default(''),
        emotional: z.string().default(''),
        wardrobe: entityIdSchema.nullable().default(null),
        props: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  lookdev: z
    .object({
      turnaround_prompt: z.string().default(''),
      expression_prompts: z.array(z.string()).default([]),
      pose_prompts: z.array(z.string()).default([]),
      asset_refs: z.array(entityIdSchema).default([]),
    })
    .default({ turnaround_prompt: '', expression_prompts: [], pose_prompts: [], asset_refs: [] }),
  review: reviewSchema,
  reference_assets: z.array(entityIdSchema).default([]),
  constraints: z.array(entityIdSchema).default([]),
});

export const propSchema = entityHeaderSchema.extend({
  type: z.literal('prop'),
  name: z.string().trim().min(1),
  story_role: z.string().default(''),
  appearance: z.string().default(''),
  materials: z.array(z.string()).default([]),
  color_palette: z.array(z.string()).default([]),
  scale: z.string().default(''),
  moving_parts: z.array(z.string()).default([]),
  markings: z.array(z.string()).default([]),
  continuity_rules: z.array(z.string()).default([]),
  character_refs: z.array(entityIdSchema).default([]),
  lookdev: z
    .object({
      final_prompt: z.string().default(''),
      asset_refs: z.array(entityIdSchema).default([]),
    })
    .default({ final_prompt: '', asset_refs: [] }),
  review: reviewSchema,
  reference_assets: z.array(entityIdSchema).default([]),
  constraints: z.array(entityIdSchema).default([]),
});

export const sceneSchema = entityHeaderSchema.extend({
  type: z.literal('scene'),
  title: z.string().trim().min(1),
  order: z.number().int().nonnegative(),
  story_goal: z.string().default(''),
  summary: z.string().optional(),
  location_description: z.string().optional(),
  location: entityIdSchema.optional(),
  point_of_view: z.string().default(''),
  story_beats: z.array(z.string()).default([]),
  setting: z
    .object({
      time: z.string().default(''),
      weather: z.string().default(''),
      spatial_layout: z.string().default(''),
      atmosphere: z.string().default(''),
      practical_lights: z.array(z.string()).default([]),
      key_props: z.array(z.string()).default([]),
    })
    .default({
      time: '',
      weather: '',
      spatial_layout: '',
      atmosphere: '',
      practical_lights: [],
      key_props: [],
    }),
  emotional_arc: z
    .object({
      from: z.string().default(''),
      through: z.string().default(''),
      to: z.string().default(''),
    })
    .default({ from: '', through: '', to: '' }),
  state_changes: z.array(z.string()).default([]),
  review: reviewSchema,
  characters: z.array(entityIdSchema).default([]),
  shots: z.array(entityIdSchema).default([]),
  constraints: z.array(entityIdSchema).default([]),
});

// Shared by planner output and persisted shots. References are names in planner
// output and canonical character IDs after the plan is applied.
export const cameraBeatSchema = z.object({
  start_seconds: z.number().nonnegative(),
  end_seconds: z.number().positive(),
  character_refs: z.array(z.string().min(1).max(200)).max(3),
  setting: z.string().min(1).max(800),
  blocking: z.string().min(1).max(1200),
  action: z.string().min(1).max(1200),
  camera: z.string().min(1).max(800),
  lighting: z.string().min(1).max(500),
  sound: z.string().min(1).max(500),
  start_frame: z.string().min(1).max(800),
  end_frame: z.string().min(1).max(800),
});

export const shotSchema = entityHeaderSchema.extend({
  type: z.literal('shot'),
  scene: entityIdSchema,
  order: z.number().int().nonnegative(),
  duration_us: z.number().int().positive(),
  visual_description: z.string().optional(),
  story_process: z.string().default(''),
  point_of_view: z.string().default(''),
  action: z.string().optional(),
  lighting: z.string().optional(),
  composition: z.string().optional(),
  audio_description: z.string().optional(),
  characters: z.array(entityIdSchema).default([]),
  camera: z
    .object({
      framing: z.string().optional(),
      movement: z.string().optional(),
      screen_direction: z.string().optional(),
      angle: z.string().default(''),
      lens: z.string().default(''),
      focus: z.string().default(''),
    })
    .default({ angle: '', lens: '', focus: '' }),
  performance: z.record(z.string(), z.unknown()).default({}),
  emotion: z
    .object({
      start: z.string().default(''),
      turn: z.string().default(''),
      end: z.string().default(''),
    })
    .default({ start: '', turn: '', end: '' }),
  dialogue: z.object({ speaker: entityIdSchema, text: z.string() }).nullable().default(null),
  dialogue_lines: z
    .array(
      z.object({
        speaker: entityIdSchema,
        text: z.string().trim().min(1),
        start_us: z.number().int().nonnegative(),
        end_us: z.number().int().positive(),
        voice_description: z.string().default(''),
      }),
    )
    .optional(),
  camera_beats: z.array(cameraBeatSchema).min(1).max(4).optional(),
  constraints: z.array(entityIdSchema).default([]),
  generation: z
    .object({
      strategy: z.enum(['fast', 'balanced', 'quality']).default('balanced'),
      preferred_mode: z.string().default('text_to_video'),
      references: z.array(entityIdSchema).default([]),
      provider_override: entityIdSchema.nullable().default(null),
    })
    .default({
      strategy: 'balanced',
      preferred_mode: 'text_to_video',
      references: [],
      provider_override: null,
    }),
  prompt_bundle: z
    .object({
      final_prompt: z.string().default(''),
      negative_prompt: z.string().default(''),
      source_refs: z.array(z.string()).default([]),
      continuity_notes: z.array(z.string()).default([]),
    })
    .default({ final_prompt: '', negative_prompt: '', source_refs: [], continuity_notes: [] }),
  review: reviewSchema,
  selected_take: entityIdSchema.nullable().default(null),
});

const timelineClipSchema = z.object({
  id: entityIdSchema,
  shot: entityIdSchema,
  take: entityIdSchema.nullable().default(null),
  start_us: z.number().int().nonnegative(),
  source_in_us: z.number().int().nonnegative().default(0),
  duration_us: z.number().int().positive(),
});

const timelineTrackSchema = z.object({
  id: entityIdSchema,
  clips: z.array(timelineClipSchema).default([]),
});

export const timelineSchema = entityHeaderSchema.extend({
  type: z.literal('timeline'),
  video_tracks: z.array(timelineTrackSchema).default([]),
  audio_tracks: z.array(timelineTrackSchema).default([]),
  subtitle_tracks: z.array(timelineTrackSchema).default([]),
});

export const assetManifestSchema = z.object({
  schema_version: z.literal(SCHEMA_VERSION),
  assets: z.array(
    z.object({
      id: entityIdSchema,
      type: z.enum(['image', 'video', 'audio', 'document', 'other']),
      object_uri: z.string().regex(/^om:\/\/object\/sha256\/[a-f0-9]{64}$/),
      original_name: z.string().min(1),
      mime_type: z.string().min(1),
      byte_size: z.number().int().nonnegative(),
      classification: z
        .enum(['public', 'internal', 'sensitive', 'sensitive_identity'])
        .default('internal'),
    }),
  ),
});

export const agentActionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('story.update'),
    premise: z.string().max(20_000).optional(),
    genres: z.array(z.string().max(100)).max(20).optional(),
    audience: z.string().max(500).optional(),
    tone: z.array(z.string().max(100)).max(20).optional(),
    themes: z.array(z.string().max(200)).max(100).optional(),
    world: z.string().max(6_000).optional(),
    rules: z.array(z.string().max(400)).max(40).optional(),
    locations: z.array(storyLocationSchema).max(8).optional(),
    visual_language: visualLanguageSchema.optional(),
    main_plot: z.string().max(30_000).optional(),
    setup: z.string().max(10_000).optional(),
    inciting_incident: z.string().max(10_000).optional(),
    midpoint: z.string().max(10_000).optional(),
    climax: z.string().max(10_000).optional(),
    resolution: z.string().max(10_000).optional(),
    segments: z.array(screenplaySegmentSchema).max(24).optional(),
    continuity_constraints: z.array(z.string().max(500)).max(200).optional(),
  }),
  z.object({
    type: z.literal('character.create'),
    key: z
      .string()
      .regex(/^@[a-z][a-z0-9_]{1,63}$/)
      .optional(),
    name: z.string().trim().min(1).max(200),
    role: z.string().max(1_000).optional(),
    motivation: z.string().max(5_000).optional(),
    background: z.string().max(10_000).optional(),
    entrance: z.string().max(5_000).optional(),
    arc: z.string().max(10_000).optional(),
    age_range: z.string().max(200).optional(),
    appearance: z.string().max(10_000).optional(),
    distinguishing_features: z.array(z.string().max(500)).max(100).optional(),
    body: z.string().max(5_000).optional(),
    face: z.string().max(5_000).optional(),
    hair: z.string().max(2_000).optional(),
    wardrobe: z.array(z.string().max(1_000)).max(100).optional(),
    headwear: z.array(z.string().max(500)).max(50).optional(),
    accessories: z.array(z.string().max(500)).max(100).optional(),
    voice_description: z.string().max(1_000).optional(),
    voice_language: z.string().max(100).optional(),
  }),
  z.object({
    type: z.literal('prop.create'),
    key: z
      .string()
      .regex(/^@[a-z][a-z0-9_]{1,63}$/)
      .optional(),
    name: z.string().trim().min(1).max(200),
    story_role: z.string().max(2_000).optional(),
    appearance: z.string().max(5_000).optional(),
    materials: z.array(z.string().max(500)).max(30).optional(),
    color_palette: z.array(z.string().max(200)).max(20).optional(),
    scale: z.string().max(500).optional(),
    moving_parts: z.array(z.string().max(500)).max(30).optional(),
    markings: z.array(z.string().max(500)).max(30).optional(),
    continuity_rules: z.array(z.string().max(1_000)).max(50).optional(),
    character_refs: z.array(z.string().min(1).max(200)).max(30).optional(),
    final_prompt: z.string().max(5_000).optional(),
  }),
  z.object({
    type: z.literal('scene.create'),
    key: z
      .string()
      .regex(/^@[a-z][a-z0-9_]{1,63}$/)
      .optional(),
    title: z.string().trim().min(1).max(200),
    story_goal: z.string().max(10_000).default(''),
    summary: z.string().max(20_000).optional(),
    location_description: z.string().max(10_000).optional(),
    point_of_view: z.string().max(2_000).optional(),
    spatial_layout: z.string().max(10_000).optional(),
    atmosphere: z.string().max(5_000).optional(),
    story_beats: z.array(z.string().max(2_000)).max(100).optional(),
    emotional_from: z.string().max(1_000).optional(),
    emotional_to: z.string().max(1_000).optional(),
    state_changes: z.array(z.string().max(2_000)).max(100).optional(),
    character_refs: z.array(z.string().min(1).max(200)).max(100).optional(),
  }),
  z.object({
    type: z.literal('shot.create'),
    scene_id: z.string().min(1),
    duration_us: z.number().int().positive(),
    character_refs: z.array(z.string().min(1).max(200)).max(100).optional(),
    framing: z.string().max(200).optional(),
    movement: z.string().max(200).optional(),
    point_of_view: z.string().max(2_000).optional(),
    lens: z.string().max(500).optional(),
    camera_angle: z.string().max(500).optional(),
    visual_description: z.string().max(20_000).optional(),
    action: z.string().max(10_000).optional(),
    lighting: z.string().max(5_000).optional(),
    composition: z.string().max(5_000).optional(),
    audio_description: z.string().max(10_000).optional(),
    performance_emotion: z.string().max(2_000).optional(),
    emotion_start: z.string().max(1_000).optional(),
    emotion_end: z.string().max(1_000).optional(),
    story_process: z.string().max(10_000).optional(),
    final_prompt: z.string().max(30_000).optional(),
    continuity_notes: z.array(z.string().max(1_000)).max(100).optional(),
    dialogue_speaker_ref: z.string().min(1).max(200).optional(),
    camera_beats: z.array(cameraBeatSchema).min(1).max(4).optional(),
    dialogue_text: z.string().max(10_000).optional(),
    dialogue_lines: z
      .array(
        z.object({
          speaker_ref: z.string().min(1).max(200),
          text: z.string().trim().min(1).max(1_000),
          start_seconds: z.number().nonnegative(),
          end_seconds: z.number().positive(),
          voice_description: z.string().max(1_000).optional(),
        }),
      )
      .max(3)
      .optional(),
  }),
  z.object({
    type: z.literal('shot.update'),
    shot_id: entityIdSchema,
    camera_beats: z.array(cameraBeatSchema).min(1).max(4).optional(),
    duration_us: z.number().int().positive().optional(),
    framing: z.string().max(200).optional(),
    movement: z.string().max(200).optional(),
    point_of_view: z.string().max(2_000).optional(),
    lens: z.string().max(500).optional(),
    camera_angle: z.string().max(500).optional(),
    performance_emotion: z.string().max(500).optional(),
    emotion_start: z.string().max(1_000).optional(),
    emotion_end: z.string().max(1_000).optional(),
    story_process: z.string().max(10_000).optional(),
    final_prompt: z.string().max(30_000).optional(),
    continuity_notes: z.array(z.string().max(1_000)).max(100).optional(),
    visual_description: z.string().max(20_000).optional(),
    action: z.string().max(10_000).optional(),
    lighting: z.string().max(5_000).optional(),
    composition: z.string().max(5_000).optional(),
    audio_description: z.string().max(10_000).optional(),
  }),
]);

export const agentPlanSchema = z.object({
  summary: z.string().trim().min(1).max(500),
  actions: z.array(agentActionSchema).max(50),
});

const nullableStringArrayJsonSchema = (maxItems: number): Record<string, unknown> => ({
  type: ['array', 'null'],
  items: { type: 'string' },
  maxItems,
});

const nullableStringJsonSchema: Record<string, unknown> = { type: ['string', 'null'] };
const agentActionJsonProperties: Record<string, unknown> = {
  type: {
    type: 'string',
    enum: [
      'story.update',
      'character.create',
      'prop.create',
      'scene.create',
      'shot.create',
      'shot.update',
    ],
  },
  premise: nullableStringJsonSchema,
  genres: nullableStringArrayJsonSchema(20),
  audience: nullableStringJsonSchema,
  tone: nullableStringArrayJsonSchema(20),
  themes: nullableStringArrayJsonSchema(100),
  world: { type: ['string', 'null'], maxLength: 6_000 },
  rules: {
    type: ['array', 'null'],
    items: { type: 'string', maxLength: 400 },
    maxItems: 40,
  },
  locations: {
    type: ['array', 'null'],
    maxItems: 8,
    items: {
      type: 'object',
      additionalProperties: false,
      required: [
        'id',
        'name',
        'description',
        'spatial_layout',
        'architecture',
        'atmosphere',
        'lighting',
        'continuity_rules',
        'reference_assets',
      ],
      properties: {
        id: { type: 'string', pattern: '^[a-z][a-z0-9_]{2,63}$' },
        name: { type: 'string', minLength: 1, maxLength: 200 },
        description: { type: 'string', maxLength: 2_000 },
        spatial_layout: { type: 'string', maxLength: 2_000 },
        architecture: { type: 'string', maxLength: 2_000 },
        atmosphere: { type: 'string', maxLength: 1_000 },
        lighting: { type: 'string', maxLength: 1_000 },
        continuity_rules: {
          type: 'array',
          maxItems: 20,
          items: { type: 'string', maxLength: 300 },
        },
        reference_assets: {
          type: 'array',
          maxItems: 20,
          items: { type: 'string', pattern: '^[a-z][a-z0-9_]{2,63}$' },
        },
      },
    },
  },
  visual_language: {
    type: ['object', 'null'],
    additionalProperties: false,
    required: ['style', 'color_palette', 'camera_language', 'lighting_language', 'texture'],
    properties: {
      style: { type: 'string', minLength: 1, maxLength: 5_000 },
      color_palette: {
        type: 'array',
        minItems: 1,
        maxItems: 20,
        items: { type: 'string', minLength: 1, maxLength: 200 },
      },
      camera_language: { type: 'string', minLength: 1, maxLength: 5_000 },
      lighting_language: { type: 'string', minLength: 1, maxLength: 5_000 },
      texture: { type: 'string', minLength: 1, maxLength: 5_000 },
    },
  },
  main_plot: nullableStringJsonSchema,
  setup: nullableStringJsonSchema,
  inciting_incident: nullableStringJsonSchema,
  midpoint: nullableStringJsonSchema,
  climax: nullableStringJsonSchema,
  resolution: nullableStringJsonSchema,
  segments: {
    type: ['array', 'null'],
    maxItems: 24,
    items: {
      type: 'object',
      additionalProperties: false,
      required: [
        'id',
        'title',
        'summary',
        'scene_refs',
        'setup_payoffs',
        'climax',
        'state_changes',
      ],
      properties: {
        id: { type: 'string', pattern: '^[a-z][a-z0-9_]{2,63}$' },
        title: { type: 'string', minLength: 1, maxLength: 200 },
        summary: { type: 'string', maxLength: 4_000 },
        scene_refs: {
          type: 'array',
          maxItems: 20,
          items: { type: 'string', pattern: '^[a-z][a-z0-9_]{2,63}$' },
        },
        setup_payoffs: nullableStringArrayJsonSchema(20),
        climax: { type: 'string', maxLength: 2_000 },
        state_changes: nullableStringArrayJsonSchema(30),
      },
    },
  },
  continuity_constraints: nullableStringArrayJsonSchema(200),
  key: { type: ['string', 'null'], pattern: '^@[a-z][a-z0-9_]{1,63}$' },
  name: nullableStringJsonSchema,
  role: nullableStringJsonSchema,
  motivation: nullableStringJsonSchema,
  background: nullableStringJsonSchema,
  entrance: nullableStringJsonSchema,
  arc: nullableStringJsonSchema,
  age_range: nullableStringJsonSchema,
  appearance: nullableStringJsonSchema,
  distinguishing_features: nullableStringArrayJsonSchema(100),
  body: nullableStringJsonSchema,
  face: nullableStringJsonSchema,
  hair: nullableStringJsonSchema,
  wardrobe: nullableStringArrayJsonSchema(100),
  headwear: nullableStringArrayJsonSchema(50),
  accessories: nullableStringArrayJsonSchema(100),
  voice_description: nullableStringJsonSchema,
  voice_language: nullableStringJsonSchema,
  story_role: nullableStringJsonSchema,
  materials: nullableStringArrayJsonSchema(30),
  color_palette: nullableStringArrayJsonSchema(20),
  scale: nullableStringJsonSchema,
  moving_parts: nullableStringArrayJsonSchema(30),
  markings: nullableStringArrayJsonSchema(30),
  continuity_rules: nullableStringArrayJsonSchema(50),
  title: nullableStringJsonSchema,
  story_goal: nullableStringJsonSchema,
  summary: nullableStringJsonSchema,
  location_description: nullableStringJsonSchema,
  point_of_view: nullableStringJsonSchema,
  spatial_layout: nullableStringJsonSchema,
  atmosphere: nullableStringJsonSchema,
  story_beats: nullableStringArrayJsonSchema(100),
  emotional_from: nullableStringJsonSchema,
  emotional_to: nullableStringJsonSchema,
  state_changes: nullableStringArrayJsonSchema(100),
  character_refs: nullableStringArrayJsonSchema(100),
  scene_id: nullableStringJsonSchema,
  shot_id: nullableStringJsonSchema,
  duration_us: { type: ['integer', 'null'], minimum: 1 },
  framing: nullableStringJsonSchema,
  movement: nullableStringJsonSchema,
  lens: nullableStringJsonSchema,
  camera_angle: nullableStringJsonSchema,
  visual_description: nullableStringJsonSchema,
  action: nullableStringJsonSchema,
  lighting: nullableStringJsonSchema,
  composition: nullableStringJsonSchema,
  audio_description: nullableStringJsonSchema,
  performance_emotion: nullableStringJsonSchema,
  emotion_start: nullableStringJsonSchema,
  emotion_end: nullableStringJsonSchema,
  story_process: nullableStringJsonSchema,
  final_prompt: nullableStringJsonSchema,
  continuity_notes: nullableStringArrayJsonSchema(100),
  dialogue_speaker_ref: nullableStringJsonSchema,
  dialogue_text: nullableStringJsonSchema,
  camera_beats: {
    type: ['array', 'null'],
    minItems: 1,
    maxItems: 4,
    items: {
      type: 'object',
      additionalProperties: false,
      required: [
        'start_seconds',
        'end_seconds',
        'character_refs',
        'setting',
        'blocking',
        'action',
        'camera',
        'lighting',
        'sound',
        'start_frame',
        'end_frame',
      ],
      properties: {
        start_seconds: { type: 'number', minimum: 0 },
        end_seconds: { type: 'number', exclusiveMinimum: 0 },
        character_refs: {
          type: 'array',
          maxItems: 3,
          items: { type: 'string', minLength: 1, maxLength: 200 },
        },
        ...Object.fromEntries(
          [
            'setting',
            'blocking',
            'action',
            'camera',
            'lighting',
            'sound',
            'start_frame',
            'end_frame',
          ].map((key) => [
            key,
            {
              type: 'string',
              minLength: 1,
              maxLength:
                key === 'action' || key === 'blocking'
                  ? 1200
                  : key === 'sound' || key === 'lighting'
                    ? 500
                    : 800,
            },
          ]),
        ),
      },
    },
  },
  dialogue_lines: {
    type: ['array', 'null'],
    maxItems: 3,
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['speaker_ref', 'text', 'start_seconds', 'end_seconds', 'voice_description'],
      properties: {
        speaker_ref: { type: 'string', minLength: 1, maxLength: 200 },
        text: { type: 'string', minLength: 1, maxLength: 1_000 },
        start_seconds: { type: 'number', minimum: 0 },
        end_seconds: { type: 'number', exclusiveMinimum: 0 },
        voice_description: nullableStringJsonSchema,
      },
    },
  },
};

/** JSON Schema sent to local harnesses so their reply is directly parseable as an AgentPlan. */
export const agentPlanJsonSchema: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'actions'],
  properties: {
    summary: { type: 'string', minLength: 1, maxLength: 500 },
    actions: {
      type: 'array',
      maxItems: 50,
      items: {
        type: 'object',
        additionalProperties: false,
        required: Object.keys(agentActionJsonProperties),
        properties: agentActionJsonProperties,
      },
    },
  },
};

const worldBibleActionPropertyNames = [
  'type',
  'premise',
  'genres',
  'audience',
  'tone',
  'themes',
  'world',
  'rules',
  'locations',
  'visual_language',
] as const;
const worldBibleActionJsonProperties = Object.fromEntries(
  worldBibleActionPropertyNames.map((name) => [name, agentActionJsonProperties[name]]),
);
worldBibleActionJsonProperties.type = { type: 'string', enum: ['story.update'] };

/** A compact strict schema for the first workflow stage; it prevents unrelated Movie IR work. */
export const worldBiblePlanJsonSchema: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'actions'],
  properties: {
    summary: { type: 'string', minLength: 1, maxLength: 300 },
    actions: {
      type: 'array',
      minItems: 1,
      maxItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: worldBibleActionPropertyNames,
        properties: worldBibleActionJsonProperties,
      },
    },
  },
};

function compactPlanJsonSchema(
  actionPropertyNames: readonly string[],
  actionTypes: readonly string[],
  options: {
    minItems?: number;
    maxItems: number;
    propertyOverrides?: Record<string, unknown>;
  },
): Record<string, unknown> {
  const properties = Object.fromEntries(
    actionPropertyNames.map((name) => [name, agentActionJsonProperties[name]]),
  );
  Object.assign(properties, options.propertyOverrides);
  properties.type = { type: 'string', enum: actionTypes };
  return {
    type: 'object',
    additionalProperties: false,
    required: ['summary', 'actions'],
    properties: {
      summary: { type: 'string', minLength: 1, maxLength: 500 },
      actions: {
        type: 'array',
        minItems: options.minItems ?? 1,
        maxItems: options.maxItems,
        items: {
          type: 'object',
          additionalProperties: false,
          required: actionPropertyNames,
          properties,
        },
      },
    },
  };
}

const plotActionPropertyNames = [
  'type',
  'premise',
  'genres',
  'audience',
  'tone',
  'themes',
  'main_plot',
  'setup',
  'inciting_incident',
  'midpoint',
  'climax',
  'resolution',
  'segments',
  'continuity_constraints',
] as const;

/** Strict workflow schema: plot design cannot silently create scenes or shots. */
export const plotPlanJsonSchema = compactPlanJsonSchema(plotActionPropertyNames, ['story.update'], {
  minItems: 1,
  maxItems: 1,
});

const characterActionPropertyNames = [
  'type',
  'key',
  'name',
  'role',
  'motivation',
  'background',
  'entrance',
  'arc',
  'age_range',
  'appearance',
  'distinguishing_features',
  'body',
  'face',
  'hair',
  'wardrobe',
  'headwear',
  'accessories',
  'voice_description',
  'voice_language',
] as const;

const propActionPropertyNames = [
  'type',
  'key',
  'name',
  'story_role',
  'appearance',
  'materials',
  'color_palette',
  'scale',
  'moving_parts',
  'markings',
  'continuity_rules',
  'character_refs',
  'final_prompt',
] as const;

/** Character planning may also create only genuinely plot-critical recurring props. */
export const characterBiblePlanJsonSchema = compactPlanJsonSchema(
  [
    ...characterActionPropertyNames,
    ...propActionPropertyNames.filter(
      (name) => !(characterActionPropertyNames as readonly string[]).includes(name),
    ),
  ],
  ['character.create', 'prop.create'],
  { minItems: 1, maxItems: 28 },
);

/** Strict workflow schema: zero actions is valid when the story has no recurring core prop. */
export const propBiblePlanJsonSchema = compactPlanJsonSchema(
  propActionPropertyNames,
  ['prop.create'],
  { minItems: 0, maxItems: 12 },
);

const segmentActionPropertyNames = [
  'type',
  'key',
  'title',
  'story_goal',
  'summary',
  'location_description',
  'point_of_view',
  'spatial_layout',
  'atmosphere',
  'story_beats',
  'emotional_from',
  'emotional_to',
  'state_changes',
  'character_refs',
  'scene_id',
  'duration_us',
  'framing',
  'movement',
  'lens',
  'camera_angle',
  'visual_description',
  'action',
  'lighting',
  'composition',
  'audio_description',
  'performance_emotion',
  'emotion_start',
  'emotion_end',
  'story_process',
  'final_prompt',
  'continuity_notes',
  'dialogue_speaker_ref',
  'dialogue_text',
  'dialogue_lines',
  'camera_beats',
] as const;

/** Strict workflow schema for paired narrative scenes and generation-ready 15-second shots. */
export const segmentScriptPlanJsonSchema = compactPlanJsonSchema(
  segmentActionPropertyNames,
  ['scene.create', 'shot.create'],
  {
    minItems: 1,
    maxItems: 48,
    propertyOverrides: { character_refs: nullableStringArrayJsonSchema(3) },
  },
);

export const movieEntitySchema = z.discriminatedUnion('type', [
  characterSchema,
  propSchema,
  sceneSchema,
  shotSchema,
  timelineSchema,
]);

export type ProjectManifest = z.infer<typeof projectManifestSchema>;
export type Brief = z.infer<typeof briefSchema>;
export type StoryBible = z.infer<typeof storyBibleSchema>;
export type Screenplay = z.infer<typeof screenplaySchema>;
export type MovieEntity = z.infer<typeof movieEntitySchema>;
export type Character = z.infer<typeof characterSchema>;
export type Prop = z.infer<typeof propSchema>;
export type Scene = z.infer<typeof sceneSchema>;
export type Shot = z.infer<typeof shotSchema>;
export type CameraBeat = z.infer<typeof cameraBeatSchema>;
export type Timeline = z.infer<typeof timelineSchema>;
export type AssetManifest = z.infer<typeof assetManifestSchema>;
export type AgentAction = z.infer<typeof agentActionSchema>;
export type AgentPlan = z.infer<typeof agentPlanSchema>;
