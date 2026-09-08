import { describe, expect, it } from 'vitest';

import {
  agentPlanJsonSchema,
  agentPlanSchema,
  characterBiblePlanJsonSchema,
  createId,
  createProjectManifest,
  orderCharactersByCreation,
  orderScenesByNarrative,
  orderShotsByNarrative,
  parseProjectManifest,
  plotPlanJsonSchema,
  propBiblePlanJsonSchema,
  segmentScriptPlanJsonSchema,
  serializeProjectManifest,
  worldBiblePlanJsonSchema,
} from './index.js';

describe('Movie IR', () => {
  it('exposes a Codex-compatible strict JSON schema without unsupported unions', () => {
    const serialized = JSON.stringify(agentPlanJsonSchema);
    expect(serialized).not.toContain('oneOf');
    expect(serialized).toContain('character.create');
    expect(serialized).toContain('visual_description');
    expect(serialized).toContain('visual_language');
    const worldSchema = JSON.stringify(worldBiblePlanJsonSchema);
    expect(worldSchema).toContain('locations');
    expect(worldSchema).not.toContain('shot.create');
    expect(JSON.stringify(plotPlanJsonSchema)).toContain('segments');
    expect(JSON.stringify(plotPlanJsonSchema)).not.toContain('scene.create');
    expect(JSON.stringify(characterBiblePlanJsonSchema)).toContain('character.create');
    expect(JSON.stringify(characterBiblePlanJsonSchema)).not.toContain('shot.create');
    expect(JSON.stringify(segmentScriptPlanJsonSchema)).toContain('scene.create');
    expect(JSON.stringify(segmentScriptPlanJsonSchema)).toContain('shot.create');
    expect(JSON.stringify(segmentScriptPlanJsonSchema)).not.toContain('story.update');
    const segmentActions = (
      (segmentScriptPlanJsonSchema.properties as Record<string, unknown>).actions as {
        items: { properties: Record<string, { maxItems?: number }> };
      }
    ).items;
    expect(segmentActions.properties.character_refs?.maxItems).toBe(3);
  });

  it('keeps every strict Codex object required list exactly aligned with its properties', () => {
    const assertStrictObjects = (value: unknown, path = 'schema'): void => {
      if (Array.isArray(value)) {
        value.forEach((item, index) => assertStrictObjects(item, `${path}[${index}]`));
        return;
      }
      if (typeof value !== 'object' || value === null) return;

      const record = value as Record<string, unknown>;
      if (record.additionalProperties === false) {
        if (!Array.isArray(record.required)) throw new Error(`${path}.required must be an array`);
        const required = (record.required as unknown[]).filter(
          (item): item is string => typeof item === 'string',
        );
        expect(required, `${path}.required must contain only strings`).toHaveLength(
          record.required.length,
        );
        expect(required.sort(), `${path}.required`).toEqual(
          Object.keys((record.properties ?? {}) as Record<string, unknown>).sort(),
        );
      }
      for (const [key, child] of Object.entries(record)) {
        assertStrictObjects(child, `${path}.${key}`);
      }
    };

    for (const schema of [
      agentPlanJsonSchema,
      worldBiblePlanJsonSchema,
      plotPlanJsonSchema,
      characterBiblePlanJsonSchema,
      propBiblePlanJsonSchema,
      segmentScriptPlanJsonSchema,
    ]) {
      assertStrictObjects(schema);
    }
  });

  it('round-trips a project manifest through stable YAML', () => {
    const original = createProjectManifest('A Film', 'zh-CN');
    const first = serializeProjectManifest(original);
    const second = serializeProjectManifest(parseProjectManifest(first));

    expect(second).toBe(first);
    expect(parseProjectManifest(second)).toEqual(original);
  });

  it('creates valid unique entity IDs', () => {
    const first = createId('shot');
    const second = createId('shot');
    expect(first).toMatch(/^shot_[a-z0-9]+$/);
    expect(second).not.toBe(first);
  });

  it('uses one deterministic narrative order for scenes and shots', () => {
    const characters = [
      { id: 'char_later', created_at: '2026-01-02T00:00:00.000Z' },
      { id: 'char_first', created_at: '2026-01-01T00:00:00.000Z' },
    ] as never;
    const scenes = [
      { id: 'scene_later', order: 2 },
      { id: 'scene_first', order: 1 },
    ] as never;
    const shots = [
      { id: 'shot_last', scene: 'scene_later', order: 1 },
      { id: 'shot_second', scene: 'scene_first', order: 2 },
      { id: 'shot_first', scene: 'scene_first', order: 1 },
    ] as never;

    expect(orderCharactersByCreation(characters).map((character) => character.id)).toEqual([
      'char_first',
      'char_later',
    ]);
    expect(orderScenesByNarrative(scenes).map((scene) => scene.id)).toEqual([
      'scene_first',
      'scene_later',
    ]);
    expect(orderShotsByNarrative(scenes, shots).map((shot) => shot.id)).toEqual([
      'shot_first',
      'shot_second',
      'shot_last',
    ]);
  });

  it('rejects absolute entrypoint paths', () => {
    const manifest = createProjectManifest('Unsafe');
    manifest.entrypoints.brief = '/tmp/brief.yaml';
    expect(() => serializeProjectManifest(manifest)).toThrow(/POSIX relative/);
  });

  it('validates bounded Direct Agent actions before they can modify Movie IR', () => {
    expect(
      agentPlanSchema.parse({
        summary: 'Create an opening scene and its first shot',
        actions: [
          {
            type: 'character.create',
            key: '@lead',
            name: 'Lin',
            appearance: 'Red raincoat',
          },
          { type: 'scene.create', title: 'Arrival', story_goal: 'Introduce the city' },
          {
            type: 'shot.create',
            scene_id: '@last_scene',
            duration_us: 4_000_000,
            character_refs: ['@lead'],
            framing: 'wide',
            visual_description: 'Lin enters the flooded station.',
          },
        ],
      }).actions,
    ).toHaveLength(3);
    expect(() =>
      agentPlanSchema.parse({
        summary: 'Unsafe plan',
        actions: [{ type: 'file.delete', path: 'openmovie.yaml' }],
      }),
    ).toThrow();
  });

  it('accepts a complete project visual language on the world action', () => {
    const plan = agentPlanSchema.parse({
      summary: 'Establish the world and its visual language',
      actions: [
        {
          type: 'story.update',
          world: 'A city suspended above an inland sea.',
          locations: [
            {
              id: 'loc_upper_city',
              name: 'Upper City',
              description: 'Wind-battered terraces above the inland sea.',
            },
          ],
          visual_language: {
            style: 'Graphic 2D animation with geometric silhouettes',
            color_palette: ['oxidized teal', 'warm ivory'],
            camera_language: 'Static wide compositions with rare axial pushes',
            lighting_language: 'Broad overcast fields and narrow amber practicals',
            texture: 'Dry-brush contours over layered painted backgrounds',
          },
        },
      ],
    });

    expect(plan.actions[0]).toMatchObject({
      type: 'story.update',
      visual_language: { style: 'Graphic 2D animation with geometric silhouettes' },
      locations: [{ id: 'loc_upper_city', name: 'Upper City' }],
    });
  });

  it('accepts persisted plot segment outlines on a story update', () => {
    const plan = agentPlanSchema.parse({
      summary: 'Build the complete plot',
      actions: [
        {
          type: 'story.update',
          main_plot: 'Amber and Kaeya trace a false wind through Mondstadt.',
          segments: [
            {
              id: 'seg_false_wind',
              title: 'The false wind',
              summary: 'Amber finds an impossible current at the city gate.',
              scene_refs: [],
              setup_payoffs: ['A silent windmill later reveals the mechanism.'],
              climax: 'Kaeya freezes the hidden conduit.',
              state_changes: ['Amber shifts from suspicion to certainty.'],
            },
          ],
        },
      ],
    });
    expect(plan.actions[0]).toMatchObject({
      type: 'story.update',
      segments: [{ id: 'seg_false_wind', title: 'The false wind' }],
    });
  });
});
