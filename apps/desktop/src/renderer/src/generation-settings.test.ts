import { describe, expect, it } from 'vitest';

import {
  defaultGenerationConcurrency,
  normalizeGenerationConcurrency,
} from './generation-settings.js';

describe('generation settings', () => {
  it('defaults to three and clamps configured concurrency to one through ten', () => {
    expect(normalizeGenerationConcurrency(null)).toBe(defaultGenerationConcurrency);
    expect(normalizeGenerationConcurrency('')).toBe(defaultGenerationConcurrency);
    expect(normalizeGenerationConcurrency('7')).toBe(7);
    expect(normalizeGenerationConcurrency(0)).toBe(1);
    expect(normalizeGenerationConcurrency(99)).toBe(10);
    expect(normalizeGenerationConcurrency('invalid')).toBe(defaultGenerationConcurrency);
  });
});
