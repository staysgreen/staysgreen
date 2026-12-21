/** Database pool / connection configuration helpers. */

export const DEFAULT_DB_POOL_MAX = 10;
export const MAX_DB_POOL_MAX = 100;

/**
 * Parses DB_POOL_MAX (integer 1..100, default 10). An unset or blank value
 * falls back to the default; malformed values throw so a typo cannot silently
 * change connection pressure or leave the pool unbounded.
 */
export function parseDbPoolMax(raw: string | undefined, fallback = DEFAULT_DB_POOL_MAX): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1 || value > MAX_DB_POOL_MAX) {
    throw new Error(
      `Invalid DB_POOL_MAX: ${JSON.stringify(raw)} (expected an integer between 1 and ${MAX_DB_POOL_MAX})`,
    );
  }
  return value;
}
