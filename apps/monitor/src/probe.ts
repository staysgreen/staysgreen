/**
 * Optional probe identity from the environment.
 *
 * - `PROBE_REGION` (preferred) or `PROBE_ID` enables regional multi-probe
 *   mode. Region names are trimmed, lowercased and must match
 *   `[a-z0-9][a-z0-9._-]{0,63}` so they are safe as DB/index values and
 *   consistent across workers (e.g. `eu-west`, `us-east-1`).
 * - With neither variable set the worker runs in the legacy single-probe
 *   mode: no region identity is recorded, scheduling and alerting behave
 *   exactly like before regional support existed.
 * - `PROBE_ID` is also used as the descriptive instance label in logs
 *   (defaults to the hostname), independent of the region name.
 */
import os from "node:os";

export interface ProbeIdentity {
  /** Canonical region name, or null for legacy single-probe mode. */
  region: string | null;
  /** Descriptive probe instance label (PROBE_ID or hostname). */
  probeId: string;
}

export const PROBE_REGION_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export function loadProbeIdentity(
  env: Record<string, string | undefined>,
  hostname: string = os.hostname(),
): ProbeIdentity {
  const probeIdRaw = env.PROBE_ID?.trim() ?? "";
  const probeId = probeIdRaw || hostname || "probe";
  const regionRaw = (env.PROBE_REGION?.trim() || env.PROBE_ID?.trim() || "").toLowerCase();
  if (!regionRaw) {
    return { region: null, probeId };
  }
  if (!PROBE_REGION_PATTERN.test(regionRaw)) {
    throw new Error(
      `Invalid PROBE_REGION "${env.PROBE_REGION ?? env.PROBE_ID}": expected 1-64 chars matching [a-z0-9][a-z0-9._-]* (e.g. eu-west)`,
    );
  }
  return { region: regionRaw, probeId };
}
