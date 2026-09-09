// Prompt-only trial. Opens the project database read-only and never submits video.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import {
  MovieWorkspace,
  MediaRepository,
  ObjectStore,
  type ProjectStore,
  type RevisionEngine,
} from '../packages/project-store/src/index.js';
import { openProjectDatabase } from '../packages/project-store/src/database.js';
import { parseProjectManifest } from '../packages/movie-ir/src/index.js';
import { CodexAppServerAdapter } from '../packages/agent-gateway/src/index.js';
import { videoGenerationPrompt, videoReferenceTakeIds } from '../apps/core/src/server.js';
import { h3PromptOutputSchema, rewriteH3Prompt } from '../apps/core/src/h3-prompt-skill.js';

const root = process.argv[2];
if (!root)
  throw new Error('Usage: node --import tsx scripts/try-h3-prompt-skill.ts PROJECT [SHOT_ID]');
const database = openProjectDatabase(join(root, '.openmovie/state.sqlite'), true);
const movies = new MovieWorkspace(root, {} as RevisionEngine);
const media = new MediaRepository(database, movies);
const project = {
  movies,
  media,
  objects: new ObjectStore(join(root, '.openmovie')),
  readManifest: async () =>
    parseProjectManifest(await readFile(join(root, 'openmovie.yaml'), 'utf8')),
} as ProjectStore;
const adapter = new CodexAppServerAdapter();
try {
  const shots = (await movies.list('shot')).filter((entity) => entity.type === 'shot');
  const shot = process.argv[3]
    ? shots.find((item) => item.id === process.argv[3])
    : shots.find((item) =>
        media.listTakes(item.id).some((take) => take.artifact.mimeType.startsWith('image/')),
      );
  if (!shot) throw new Error('No storyboard-backed shot is available for this prompt-only trial.');
  const references = await videoReferenceTakeIds(project, shot.id);
  const baseline = await videoGenerationPrompt(project, '', shot.id, {
    referenceTakeIds: references,
  });
  const output = resolve('artifacts', `h3-skill-trial-${Date.now()}`);
  await mkdir(output, { recursive: true });
  await writeFile(join(output, 'before.txt'), baseline);
  console.log(
    JSON.stringify({
      shotId: shot.id,
      references: references.length,
      baselineCharacters: baseline.length,
      output,
    }),
  );
  const rewritten = await rewriteH3Prompt(
    { baseline, referenceCount: references.length, durationSeconds: 15 },
    async (text) =>
      (
        await adapter.runTurn({
          cwd: root,
          text,
          model: 'gpt-5.6-luna',
          effort: 'none',
          timeoutMs: 300_000,
          outputSchema: h3PromptOutputSchema,
        })
      ).text,
  );
  await writeFile(join(output, 'after.txt'), rewritten.prompt);
  await writeFile(
    join(output, 'metadata.json'),
    JSON.stringify(
      {
        ...rewritten.skill,
        shotId: shot.id,
        references,
        beforeCharacters: baseline.length,
        afterCharacters: rewritten.prompt.length,
        videoSubmitted: false,
      },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify({
      status: 'validated',
      afterCharacters: rewritten.prompt.length,
      output,
      videoSubmitted: false,
    }),
  );
} finally {
  adapter.stop();
  database.close();
}
