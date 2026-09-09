import { cp, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const destination = resolve(root, 'apps/core/dist/skills/h3-prompt-writing');
await mkdir(destination, { recursive: true });
await cp(resolve(root, 'apps/core/resources/skills/h3-prompt-writing'), destination, {
  recursive: true,
});
