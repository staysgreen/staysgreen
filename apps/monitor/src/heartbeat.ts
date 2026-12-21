/**
 * Worker identity for the liveness heartbeat written to worker_heartbeats.
 * The id comes from WORKER_ID when set, otherwise `<hostname>-<pid>` (unique
 * per container/process); version/region are optional deployment metadata.
 */
import { hostname as osHostname } from "node:os";

export interface WorkerIdentity {
  workerId: string;
  startedAt: Date;
  version: string | null;
  region: string | null;
}

const MAX_WORKER_ID_LENGTH = 200;
const MAX_METADATA_LENGTH = 100;

function clean(value: string | undefined | null): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed.slice(0, MAX_METADATA_LENGTH) : null;
}

export function loadWorkerIdentity(
  env: Record<string, string | undefined>,
  opts: {
    hostname?: string;
    pid?: number;
    now?: Date;
  } = {},
): WorkerIdentity {
  const host = (opts.hostname ?? osHostname()).trim() || "worker";
  const pid = opts.pid ?? process.pid;
  const configuredId = env.WORKER_ID?.trim();
  const workerId = (configuredId ? configuredId : `${host}-${pid}`).slice(0, MAX_WORKER_ID_LENGTH);
  return {
    workerId,
    startedAt: opts.now ?? new Date(),
    version: clean(env.WORKER_VERSION ?? env.STAYSGREEN_VERSION),
    region: clean(env.WORKER_REGION),
  };
}
