import { mkdtemp, readFile, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { TaskEngine } from '@openmovie/task-engine';
import { stringifyYaml } from '@openmovie/movie-ir';

import { ProjectStore, ProjectStoreError } from './index.js';
import { openProjectDatabase } from './database.js';

describe('ProjectStore', () => {
  it('creates, reopens, and locks a portable project', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-project-'));
    const root = join(parent, 'movie');
    const first = await ProjectStore.create(root, {
      title: 'Test Movie',
      locale: 'zh-CN',
      description: '  原神蒙德的冒险短片，温暖的二次元画风。  ',
    });
    expect((await first.readManifest()).project.title).toBe('Test Movie');
    expect((await first.movies.getStory()).brief.description).toBe(
      '原神蒙德的冒险短片，温暖的二次元画风。',
    );
    await first.movies.updateStory({
      premise: 'A generated plot',
      themes: [],
      world: '',
      rules: [],
      expectedRevisionId: first.revisions.currentRevisionId(),
      authorId: 'user_local',
    });

    await expect(ProjectStore.open(root)).rejects.toBeInstanceOf(ProjectStoreError);
    await first.close();

    const reopened = await ProjectStore.open(root);
    expect(reopened.revisions.list()).toHaveLength(2);
    expect((await reopened.movies.getStory()).brief).toMatchObject({
      description: '原神蒙德的冒险短片，温暖的二次元画风。',
      premise: 'A generated plot',
    });
    await reopened.close();

    const database = openProjectDatabase(join(root, '.openmovie', 'state.sqlite'), true);
    expect(
      database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'branches'")
        .get(),
    ).toBeUndefined();
    database.close();
  });

  it('rebuilds missing runtime state from the portable Movie IR source tree', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-recovered-state-'));
    const root = join(parent, 'movie');
    const project = await ProjectStore.create(root, { title: 'Recoverable' });
    const scene = await project.movies.createScene({
      title: 'Persisted in YAML',
      expectedRevisionId: project.revisions.currentRevisionId(),
      authorId: 'user_local',
    });
    await project.close();
    await rename(
      join(root, '.openmovie', 'state.sqlite'),
      join(root, '.openmovie', 'state.sqlite.lost'),
    );

    const recovered = await ProjectStore.open(root);
    const recoveredScene = await recovered.movies.read('scene', scene.entity.id);
    expect(recoveredScene.type === 'scene' && recoveredScene.title).toBe('Persisted in YAML');
    expect(recovered.revisions.list()).toMatchObject([
      { authorId: 'openmovie_recovery', message: 'Recover runtime state from Movie IR' },
    ]);
    expect(await recovered.revisions.workingChanges()).toEqual([]);
    expect((await recovered.doctor.run()).status).toBe('healthy');
    await recovered.close();
  });

  it('deduplicates objects by SHA-256', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-objects-'));
    const source = join(parent, 'frame.png');
    await writeFile(
      source,
      Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), Buffer.from('fixture')]),
    );
    const project = await ProjectStore.create(join(parent, 'movie'), { title: 'Objects' });
    const first = await project.objects.importFile(source);
    const second = await project.objects.importFile(source);

    expect(second.uri).toBe(first.uri);
    expect(first.mimeType).toBe('image/png');
    expect(await readFile(first.path)).toEqual(await readFile(second.path));
    await project.close();
  });

  it('reports storage and only clears rebuildable project data', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-storage-'));
    const project = await ProjectStore.create(join(parent, 'movie'), { title: 'Storage' });
    const object = await project.objects.importBytes(Buffer.from('permanent media'), 'take.bin');
    await writeFile(join(project.metadataRoot, 'cache', 'render.tmp'), Buffer.alloc(100));
    await writeFile(join(project.metadataRoot, 'previews', 'thumbnail.tmp'), Buffer.alloc(50));
    await writeFile(join(project.metadataRoot, 'temp', 'download.tmp'), Buffer.alloc(25));

    const before = await project.storage.report();
    expect(before.categories.objects).toBeGreaterThanOrEqual(15);
    expect(before.reclaimableBytes).toBe(175);
    expect(before.disk.freeBytes).toBeGreaterThan(0);

    const after = await project.storage.clean(['cache', 'previews', 'temp']);
    expect(after.reclaimableBytes).toBe(0);
    expect(await readFile(object.path, 'utf8')).toBe('permanent media');
    await project.close();
  });

  it('commits and restores revisions with optimistic concurrency', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-revision-'));
    const project = await ProjectStore.create(join(parent, 'movie'), { title: 'Original' });
    const initial = project.revisions.currentRevisionId();
    const changed = await project.revisions.commit({
      expectedRevisionId: initial,
      authorType: 'user',
      authorId: 'user_local',
      message: 'Rename movie',
      patch: [{ op: 'replace', path: '/project/title', value: 'Changed' }],
    });
    expect((await project.readManifest()).project.title).toBe('Changed');

    await expect(
      project.revisions.commit({
        expectedRevisionId: initial,
        authorType: 'agent',
        authorId: 'agent_test',
        message: 'Stale write',
        patch: [{ op: 'replace', path: '/project/title', value: 'Wrong' }],
      }),
    ).rejects.toMatchObject({ code: 'REVISION_CONFLICT' });

    const restored = await project.revisions.restore(initial!, changed.id, 'user_local');
    expect(restored.parentId).toBe(changed.id);
    expect(restored.id).not.toBe(initial);
    expect(project.revisions.currentRevisionId()).toBe(restored.id);
    expect(project.revisions.list().map((revision) => revision.id)).toEqual([
      restored.id,
      changed.id,
      initial,
    ]);
    expect((await project.readManifest()).project.title).toBe('Original');
    await project.close();
  });

  it('persists task state and event history inside the movie project', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-tasks-'));
    const root = join(parent, 'movie');
    const project = await ProjectStore.create(root, { title: 'Persistent Tasks' });
    const engine = new TaskEngine(project.taskPersistence);
    engine.registerStep('plan', () => Promise.resolve({ scenes: 3 }));
    const task = engine.create('Plan three scenes', [
      { kind: 'plan', title: 'Plan', input: { count: 3 } },
    ]);
    expect((await engine.run(task.id)).status).toBe('succeeded');
    const eventCount = engine.listEvents(task.id).length;
    await project.close();

    const reopened = await ProjectStore.open(root);
    const restoredEngine = new TaskEngine(reopened.taskPersistence);
    expect(restoredEngine.get(task.id).steps[0]?.output).toEqual({ scenes: 3 });
    expect(restoredEngine.listEvents(task.id)).toHaveLength(eventCount);
    await reopened.close();
  });

  it('summarizes priced and unpriced Provider usage for the current month', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-usage-'));
    const project = await ProjectStore.create(join(parent, 'movie'), { title: 'Usage' });
    project.usage.record({
      taskId: 'task_usage',
      providerId: 'provider_test',
      modelId: 'model_test',
      capability: 'text.generate',
      requestHash: 'request_1',
      usage: { inputTokens: 12, outputTokens: 4, costUsdMicros: 1_500 },
    });
    project.usage.record({
      providerId: 'provider_test',
      modelId: 'model_test',
      capability: 'image.generate',
      requestHash: 'request_2',
    });
    expect(project.usage.summary()).toMatchObject({
      runCount: 2,
      inputTokens: 12,
      outputTokens: 4,
      costUsdMicros: 1_500,
      unpricedRunCount: 1,
    });
    await project.close();
  });

  it('commits scene and shot files atomically in a full project snapshot', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-entities-'));
    const project = await ProjectStore.create(join(parent, 'movie'), { title: 'Entities' });
    const sceneResult = await project.movies.createScene({
      title: 'Arrival',
      storyGoal: 'The protagonist reaches the city',
      expectedRevisionId: project.revisions.currentRevisionId(),
      authorId: 'user_local',
    });
    const shotResult = await project.movies.createShot({
      sceneId: sceneResult.entity.id,
      durationUs: 4_000_000,
      framing: 'wide',
      movement: 'slow_push',
      expectedRevisionId: sceneResult.revision.id,
      authorId: 'user_local',
    });

    expect(shotResult.revision.changedPaths).toEqual([
      'openmovie.yaml',
      `scenes/${sceneResult.entity.id}.yaml`,
      `shots/${shotResult.entity.id}.yaml`,
    ]);
    const scene = await project.movies.read('scene', sceneResult.entity.id);
    expect(scene.type === 'scene' && scene.shots).toContain(shotResult.entity.id);
    expect(project.revisions.list()[0]?.manifestHash).toHaveLength(64);
    const diff = project.revisions.diff(shotResult.revision.id);
    expect(diff.files.find((file) => file.path.startsWith('shots/'))?.status).toBe('added');
    expect(
      diff.files
        .find((file) => file.path.startsWith('scenes/'))
        ?.changes.some((change) => change.pointer === '/shots/0'),
    ).toBe(true);

    if (scene.type !== 'scene') throw new Error('Expected a scene');
    await writeFile(
      join(project.root, 'scenes', `${scene.id}.yaml`),
      stringifyYaml({ ...scene, title: 'Externally edited title' }),
    );
    const working = await project.revisions.workingChanges();
    expect(
      working
        .find((file) => file.path === `scenes/${scene.id}.yaml`)
        ?.changes.some((change) => change.pointer === '/title'),
    ).toBe(true);
    await project.close();
  });

  it('tracks generated Takes, evaluations, and selection as a Movie Revision', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-takes-'));
    const project = await ProjectStore.create(join(parent, 'movie'), { title: 'Takes' });
    const character = await project.movies.createCharacter({
      name: 'Mara',
      appearance: 'Yellow coat',
      expectedRevisionId: project.revisions.currentRevisionId(),
      authorId: 'user_local',
    });
    const scene = await project.movies.createScene({
      title: 'Opening',
      expectedRevisionId: character.revision.id,
      authorId: 'user_local',
    });
    const shot = await project.movies.createShot({
      sceneId: scene.entity.id,
      durationUs: 2_000_000,
      expectedRevisionId: scene.revision.id,
      authorId: 'user_local',
    });
    const object = await project.objects.importBytes(
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1]),
      'take.png',
    );
    const take = await project.media.createTake({
      shotId: shot.entity.id,
      object,
      runId: 'task_test',
      provider: { providerId: 'fake', model: 'fake-image-v1' },
      generation: { requestHash: 'request_hash' },
    });
    const videoObject = await project.objects.importBytes(
      Buffer.from('AAAAHGZ0eXBtcDQyAAAAAG1wNDJpc29t', 'base64'),
      'take.mp4',
    );
    const videoTake = await project.media.createTake({
      shotId: shot.entity.id,
      object: videoObject,
      runId: 'task_video',
      provider: { providerId: 'fake', model: 'fake-video-v1' },
      generation: { requestHash: 'video_request_hash' },
    });
    expect(project.media.selectedTakeIds('shot', 'image')).toEqual({
      [shot.entity.id]: take.id,
    });
    expect(project.media.selectedTakeIds('shot', 'video')).toEqual({
      [shot.entity.id]: videoTake.id,
    });
    const lookdevTake = await project.media.createTake({
      shotId: shot.entity.id,
      target: { type: 'character', id: character.entity.id },
      object,
      runId: 'task_lookdev',
      provider: { providerId: 'fake', model: 'fake-image-v1' },
      generation: { requestHash: 'lookdev_request_hash' },
    });
    const newerLookdevTake = await project.media.createTake({
      shotId: shot.entity.id,
      target: { type: 'character', id: character.entity.id },
      object,
      runId: 'task_lookdev_retry',
      provider: { providerId: 'fake', model: 'fake-image-v1' },
      generation: { requestHash: 'lookdev_retry_request_hash' },
    });
    project.media.recordEvaluation({
      takeId: take.id,
      evaluator: 'test.rules',
      status: 'passed',
      score: 1,
      findings: [],
      provenance: { deterministic: true },
    });

    const lookdevHistory = project.media
      .listTakes(shot.entity.id)
      .filter((item) => item.target.type === 'character');
    expect(lookdevHistory.find((item) => item.id === lookdevTake.id)).toMatchObject({
      id: lookdevTake.id,
      target: { type: 'character', id: character.entity.id },
      artifact: { mimeType: 'image/png', objectUri: object.uri },
      selected: false,
    });
    expect(lookdevHistory.find((item) => item.id === newerLookdevTake.id)?.selected).toBe(true);
    await project.media.selectTake({
      takeId: lookdevTake.id,
      expectedRevisionId: shot.revision.id,
      authorId: 'user_local',
    });
    expect(
      project.media.listTakes(shot.entity.id).find((item) => item.id === lookdevTake.id)?.selected,
    ).toBe(true);
    expect(project.media.listEvaluations(take.id)[0]).toMatchObject({
      status: 'passed',
      score: 1,
    });
    const analysis = project.media.recordAnalysis({
      takeId: take.id,
      kind: 'image',
      providerId: 'fake',
      modelId: 'fake-vision-v1',
      summary: 'A deterministic opening frame.',
      evidence: [{ description: 'Fixture frame' }],
      provenance: { frameCount: 1 },
    });
    expect(project.media.listAnalyses(take.id)[0]).toMatchObject({
      id: analysis.id,
      kind: 'image',
    });
    const feedback = await project.feedback.create({
      targetType: 'take',
      targetId: take.id,
      body: 'Increase the contrast around the subject',
      authorId: 'reviewer_local',
      timeRangeUs: { startUs: 250_000, endUs: 750_000 },
    });
    expect(project.feedback.list({ targetType: 'take', targetId: take.id })).toMatchObject([
      {
        id: feedback.id,
        status: 'open',
        timeRangeUs: { startUs: 250_000, endUs: 750_000 },
      },
    ]);
    const selected = await project.media.selectTake({
      takeId: take.id,
      expectedRevisionId: shot.revision.id,
      authorId: 'user_local',
    });
    if (!selected.shot || !selected.revisionId) {
      throw new Error('Selecting a shot Take must commit a shot revision');
    }
    expect(selected.shot.selected_take).toBe(take.id);
    expect(selected.revisionId).toBe(project.revisions.currentRevisionId());
    const story = await project.movies.getStory();
    expect(story.screenplay.scenes).toContain(scene.entity.id);
    const storyUpdate = await project.movies.updateStory({
      premise: 'A precise opening image establishes the world.',
      themes: ['discovery'],
      world: 'A near-future city',
      rules: ['Keep screen direction consistent'],
      expectedRevisionId: selected.revisionId,
      authorId: 'user_local',
    });
    expect(storyUpdate.bible.themes).toEqual(['discovery']);
    expect(project.feedback.resolve(feedback.id, storyUpdate.revision.id)).toMatchObject({
      status: 'resolved',
      resolutionRevisionId: storyUpdate.revision.id,
    });
    const assembled = await project.movies.assembleTimeline({
      expectedRevisionId: storyUpdate.revision.id,
      authorId: 'user_local',
    });
    expect(assembled.timeline.video_tracks[0]?.clips[0]).toMatchObject({
      shot: shot.entity.id,
      take: take.id,
      start_us: 0,
      duration_us: 2_000_000,
    });
    const reassembled = await project.movies.assembleTimeline({
      expectedRevisionId: assembled.revision.id,
      authorId: 'user_local',
    });
    expect(reassembled.timeline.video_tracks[0]?.clips[0]?.id).toBe(
      assembled.timeline.video_tracks[0]?.clips[0]?.id,
    );
    const render = project.media.recordTimelineRender({
      sourceRevisionId: reassembled.revision.id,
      timelineRevision: reassembled.timeline.revision,
      object,
      durationUs: 2_000_000,
    });
    expect(project.media.listTimelineRenders()[0]).toMatchObject({
      id: render.id,
      sourceRevisionId: reassembled.revision.id,
      durationUs: 2_000_000,
    });
    await project.close();
  });

  it('reviews and atomically applies Direct Agent proposals as Movie Revisions', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-proposals-'));
    const project = await ProjectStore.create(join(parent, 'movie'), { title: 'Proposals' });
    const scene = await project.movies.createScene({
      title: 'Opening',
      expectedRevisionId: project.revisions.currentRevisionId(),
      authorId: 'user_local',
    });
    const shot = await project.movies.createShot({
      sceneId: scene.entity.id,
      durationUs: 2_000_000,
      framing: 'wide',
      expectedRevisionId: scene.revision.id,
      authorId: 'user_local',
    });
    const feedback = await project.feedback.create({
      targetType: 'shot',
      targetId: shot.entity.id,
      body: 'Move closer and emphasize uncertainty',
      authorId: 'reviewer_local',
    });
    const proposal = project.proposals.create({
      baseRevisionId: shot.revision.id,
      authorId: 'direct_agent',
      feedbackId: feedback.id,
      plan: {
        summary: 'Tighten the opening performance',
        actions: [
          {
            type: 'shot.update',
            shot_id: shot.entity.id,
            framing: 'medium close-up',
            performance_emotion: 'uncertain',
          },
        ],
      },
    });

    const accepted = await project.proposals.accept(proposal.id, shot.revision.id);
    const updated = await project.movies.read('shot', shot.entity.id);
    expect(accepted).toMatchObject({
      status: 'accepted',
      baseRevisionId: shot.revision.id,
      acceptedRevisionId: project.revisions.currentRevisionId(),
    });
    expect(updated).toMatchObject({
      type: 'shot',
      camera: { framing: 'medium close-up' },
      performance: { emotion: 'uncertain' },
    });
    expect(project.feedback.list({ targetId: shot.entity.id })[0]).toMatchObject({
      id: feedback.id,
      status: 'resolved',
      resolutionRevisionId: accepted.acceptedRevisionId,
    });
    expect(project.revisions.list()[0]).toMatchObject({
      id: accepted.acceptedRevisionId,
      authorType: 'agent',
      message: 'Tighten the opening performance',
    });
    await project.close();
  });

  it('refuses stale Direct Agent proposals after the project head changes', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-stale-proposal-'));
    const project = await ProjectStore.create(join(parent, 'movie'), { title: 'Stale Proposal' });
    const baseRevisionId = project.revisions.currentRevisionId();
    if (!baseRevisionId) throw new Error('Expected initial Revision');
    const proposal = project.proposals.create({
      baseRevisionId,
      authorId: 'direct_agent',
      plan: {
        summary: 'Update the story world',
        actions: [{ type: 'story.update', world: 'A distant ocean colony' }],
      },
    });
    const scene = await project.movies.createScene({
      title: 'Concurrent edit',
      expectedRevisionId: baseRevisionId,
      authorId: 'user_local',
    });

    await expect(project.proposals.accept(proposal.id, scene.revision.id)).rejects.toThrow(
      /does not target the expected Revision/,
    );
    expect(project.proposals.list('pending')[0]?.id).toBe(proposal.id);
    await project.close();
  });

  it('applies a complete story, cast, scene, and storyboard plan atomically', async () => {
    const parent = await mkdtemp(join(tmpdir(), 'openmovie-complete-plan-'));
    const project = await ProjectStore.create(join(parent, 'movie'), { title: 'Complete Plan' });
    const baseRevisionId = project.revisions.currentRevisionId();
    if (!baseRevisionId) throw new Error('Expected initial Revision');
    const proposal = project.proposals.create({
      baseRevisionId,
      authorId: 'direct_agent',
      plan: {
        summary: 'Establish the complete opening sequence',
        actions: [
          {
            type: 'story.update',
            premise: 'A courier discovers a city-sized deception.',
            genres: ['mystery'],
            audience: 'Adults',
            tone: ['tense'],
            world: 'A flooded city survives behind projected skies.',
            themes: ['identity'],
            rules: ['Projectors cannot reproduce lightning.'],
            locations: [
              {
                id: 'loc_false_harbor',
                name: 'False Harbor',
                description: 'A flooded harbor below the projected sky.',
                spatial_layout: '',
                architecture: '',
                atmosphere: '',
                lighting: '',
                continuity_rules: [],
                reference_assets: [],
              },
            ],
            visual_language: {
              style: 'Layered cut-paper animation',
              color_palette: ['storm blue', 'signal yellow'],
              camera_language: 'Locked tableaux and restrained axial pushes',
              lighting_language: 'Flat rain ambience with graphic lightning accents',
              texture: 'Visible paper fibers and painted edges',
            },
            main_plot: 'Mara follows flaws in the false sky to the city projector.',
            setup: 'Mara works the night harbor under an artificial sky.',
            inciting_incident: 'Lightning reveals a painted seam.',
            midpoint: 'The compass points toward the projector, not north.',
            climax: 'Mara shuts down the false sky during the storm.',
            resolution: 'The city sees real stars for the first time.',
            segments: [
              {
                id: 'seg_false_lightning',
                title: 'False lightning',
                summary: 'Mara discovers and follows the flaw in the projected sky.',
                scene_refs: [],
                setup_payoffs: ['The compass points toward the projector.'],
                climax: 'Mara shuts down the false sky.',
                state_changes: ['The city learns the truth.'],
              },
            ],
            continuity_constraints: ['The silver compass remains in Mara’s left hand.'],
          },
          {
            type: 'character.create',
            key: '@courier',
            name: 'Mara',
            role: 'Protagonist',
            motivation: 'Find her missing brother',
            age_range: '30s',
            appearance: 'Weathered yellow coat',
            distinguishing_features: ['Silver compass'],
            background: 'A harbor courier raised by projection engineers.',
            entrance: 'First seen crossing the flooded dock alone.',
            arc: 'From obedient courier to truth teller.',
            body: 'Compact athletic build',
            face: 'Angular face with a scar through the right eyebrow',
            hair: 'Short black rain-soaked hair',
            wardrobe: ['Weathered yellow oilskin coat', 'Charcoal knit layers'],
            headwear: ['Dark wool watch cap'],
            accessories: ['Silver compass', 'Canvas courier satchel'],
            voice_description: 'Low, restrained contralto with clipped delivery',
            voice_language: 'English',
          },
          {
            type: 'prop.create',
            key: '@silver_compass',
            name: 'Silver compass',
            story_role: 'Points toward the hidden projector instead of north.',
            appearance: 'Palm-sized tarnished silver compass with a cracked blue enamel lid.',
            materials: ['tarnished silver', 'blue enamel', 'glass'],
            color_palette: ['cold silver', 'weathered blue'],
            scale: 'Fits in Mara’s left palm',
            moving_parts: ['hinged lid', 'needle'],
            markings: ['crack across the enamel lid'],
            continuity_rules: ['Remains in Mara’s left hand after discovery.'],
            character_refs: ['@courier'],
            final_prompt: 'Hero prop design sheet for Mara’s silver compass.',
          },
          {
            type: 'scene.create',
            key: '@harbor',
            title: 'False Lightning',
            story_goal: 'Reveal the first flaw in the city illusion',
            location_description: 'A night harbor beneath an artificial sky',
            point_of_view: 'Mara subjective',
            spatial_layout: 'Long pier east-west; projector tower beyond the northern seawall.',
            atmosphere: 'Cold rain, salt mist, intermittent false lightning',
            story_beats: ['Routine crossing', 'Impossible lightning', 'Compass reaction'],
            emotional_from: 'weary',
            emotional_to: 'suspicious',
            state_changes: ['Mara begins doubting the projected sky.'],
            character_refs: ['@courier'],
          },
          {
            type: 'shot.create',
            scene_id: '@harbor',
            duration_us: 4_000_000,
            character_refs: ['@courier'],
            framing: 'wide',
            movement: 'slow push in',
            point_of_view: 'Mara subjective',
            lens: '35mm anamorphic',
            camera_angle: 'low eye-level',
            visual_description: 'Mara stands as lightning tears the painted sky.',
            action: 'She opens the compass.',
            camera_beats: [
              {
                start_seconds: 0,
                end_seconds: 4,
                character_refs: ['@courier'],
                setting: 'Night harbor',
                blocking: 'Mara alone at the pier',
                action: 'Mara opens the compass',
                camera: 'Slow push in',
                lighting: 'Blue lightning',
                sound: 'Distant thunder',
                start_frame: 'Mara holds the closed compass',
                end_frame: 'Mara studies the open compass',
              },
            ],
            lighting: 'Cold blue lightning',
            composition: 'Mara isolated in the lower third',
            audio_description: 'Distant thunder and rigging',
            performance_emotion: 'suspicious',
            emotion_start: 'weary',
            emotion_end: 'alarmed certainty',
            story_process: 'False lightning reveals the first physical flaw in the city illusion.',
            final_prompt:
              'Cinematic rainy night harbor, Mara in a yellow oilskin coat, slow anamorphic push-in as false lightning tears the painted sky.',
            continuity_notes: ['Compass in left hand', 'Yellow coat soaked by rain'],
            dialogue_speaker_ref: '@courier',
            dialogue_text: 'That flash was wrong.',
            dialogue_lines: [
              {
                speaker_ref: '@courier',
                text: 'That flash was wrong.',
                start_seconds: 1,
                end_seconds: 2.5,
                voice_description: 'Low restrained contralto',
              },
            ],
          },
        ],
      },
    });

    await project.proposals.accept(proposal.id, baseRevisionId);
    const story = await project.movies.getStory();
    const characters = await project.movies.list('character');
    const props = await project.movies.list('prop');
    const scenes = await project.movies.list('scene');
    const shots = await project.movies.list('shot');
    expect(shots[0]).toMatchObject({
      camera_beats: [
        {
          start_seconds: 0,
          end_seconds: 4,
          character_refs: [characters[0]?.id],
          action: 'Mara opens the compass',
        },
      ],
    });
    expect(story.brief).toMatchObject({
      premise: 'A courier discovers a city-sized deception.',
      genres: ['mystery'],
      audience: 'Adults',
      tone: ['tense'],
    });
    expect(props).toHaveLength(1);
    expect(props[0]).toMatchObject({
      type: 'prop',
      name: 'Silver compass',
      character_refs: [characters[0]?.id],
    });
    expect(story.bible).toMatchObject({
      world: 'A flooded city survives behind projected skies.',
      themes: ['identity'],
      locations: [{ id: 'loc_false_harbor', name: 'False Harbor' }],
      visual_language: { style: 'Layered cut-paper animation' },
    });
    expect(story.screenplay).toMatchObject({
      main_plot: 'Mara follows flaws in the false sky to the city projector.',
      segments: [{ id: 'seg_false_lightning', title: 'False lightning' }],
      dramatic_structure: {
        setup: 'Mara works the night harbor under an artificial sky.',
        climax: 'Mara shuts down the false sky during the storm.',
      },
      continuity_constraints: ['The silver compass remains in Mara’s left hand.'],
    });
    expect(characters[0]).toMatchObject({
      name: 'Mara',
      role: 'Protagonist',
      background: 'A harbor courier raised by projection engineers.',
      identity: { body: 'Compact athletic build', hair: 'Short black rain-soaked hair' },
      wardrobe: [
        {
          garments: ['Weathered yellow oilskin coat', 'Charcoal knit layers'],
          headwear: ['Dark wool watch cap'],
          accessories: ['Silver compass', 'Canvas courier satchel'],
        },
      ],
      review: { status: 'passed', reviewer: 'openmovie.creative_review_agent.v1' },
    });
    expect(scenes[0]).toMatchObject({
      title: 'False Lightning',
      characters: [(characters[0] as { id: string }).id],
      point_of_view: 'Mara subjective',
      setting: {
        spatial_layout: 'Long pier east-west; projector tower beyond the northern seawall.',
      },
      emotional_arc: { from: 'weary', to: 'suspicious' },
      review: { status: 'passed' },
    });
    expect(shots[0]).toMatchObject({
      visual_description: 'Mara stands as lightning tears the painted sky.',
      action: 'She opens the compass.',
      dialogue: { text: 'That flash was wrong.' },
      characters: [(characters[0] as { id: string }).id],
      story_process: 'False lightning reveals the first physical flaw in the city illusion.',
      point_of_view: 'Mara subjective',
      camera: { lens: '35mm anamorphic', angle: 'low eye-level' },
      emotion: { start: 'weary', turn: 'suspicious', end: 'alarmed certainty' },
      prompt_bundle: {
        final_prompt:
          'Cinematic rainy night harbor, Mara in a yellow oilskin coat, slow anamorphic push-in as false lightning tears the painted sky.',
        continuity_notes: ['Compass in left hand', 'Yellow coat soaked by rain'],
      },
      review: { status: 'passed' },
    });
    await project.close();
  });
});
