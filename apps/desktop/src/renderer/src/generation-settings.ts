export const defaultGenerationConcurrency = 3;

export function normalizeGenerationConcurrency(raw: string | number | null): number {
  if (raw === null || raw === '') return defaultGenerationConcurrency;
  const value = Number(raw);
  return Number.isInteger(value) ? Math.max(1, Math.min(10, value)) : defaultGenerationConcurrency;
}
