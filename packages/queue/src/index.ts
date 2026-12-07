/**
 * BullMQ-based queue service for monitor checks.
 *
 * The API owns scheduling: it creates/upserts one repeatable job per active
 * monitor (`monitor-<id>`); workers consume check jobs. This keeps API and
 * worker processes stateless and horizontally scalable.
 */
import { Queue } from "bullmq";
import Redis from "ioredis";

export const QUEUE_NAME = "monitor-checks";

export interface MonitorJobInput {
  id: string;
  intervalSeconds: number;
  status: string;
}

export interface QueueService {
  ping(): Promise<boolean>;
  ensureMonitorJob(monitor: MonitorJobInput): Promise<void>;
  removeMonitorJob(monitorId: string): Promise<void>;
  reconcileMonitors(active: MonitorJobInput[]): Promise<void>;
  close(): Promise<void>;
}

function parseRedisUrl(url: string) {
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    port: Number(parsed.port || 6379),
    username: parsed.username || undefined,
    // redis://:password@host vs redis://user:pass@host
    password: parsed.password || undefined,
  };
}

export function getQueueConnection(redisUrl: string): Redis {
  const opts = parseRedisUrl(redisUrl);
  return new Redis({ ...opts, maxRetriesPerRequest: null });
}

export function createQueueService(redisUrl: string): QueueService {
  const connection = getQueueConnection(redisUrl);
  const queue = new Queue(QUEUE_NAME, { connection });

  return {
    async ping() {
      const res = await connection.ping();
      return res === "PONG";
    },

    async ensureMonitorJob(monitor: MonitorJobInput) {
      const everyMs = monitor.intervalSeconds * 1000;

      // Upsert semantics: if the repeat interval changed, drop the old one first.
      const existing = await queue.getRepeatableJobs();
      const stale = existing.find(
        (j) => j.key?.includes(monitor.id) && Number(j.every) !== everyMs,
      );
      if (stale?.key) {
        await queue.removeRepeatableByKey(stale.key);
      }

      if (monitor.status === "paused") {
        return; // paused monitors have no scheduled checks
      }

      await queue.add(
        "check",
        { monitorId: monitor.id },
        {
          jobId: `monitor-${monitor.id}`,
          repeat: { every: everyMs },
          removeOnComplete: { count: 50 },
          removeOnFail: { count: 50 },
        },
      );
    },

    async removeMonitorJob(monitorId: string) {
      const existing = await queue.getRepeatableJobs();
      const match = existing.find((j) => j.key?.includes(monitorId));
      if (match?.key) {
        await queue.removeRepeatableByKey(match.key);
      }
    },

    async reconcileMonitors(active: MonitorJobInput[]) {
      const existing = await queue.getRepeatableJobs();
      const wantedIds = new Set(active.map((m) => m.id));

      for (const monitor of active) {
        const match = existing.find((j) => j.key?.includes(monitor.id));
        if (!match || Number(match.every) !== monitor.intervalSeconds * 1000) {
          await this.ensureMonitorJob(monitor);
        }
      }

      // Drop repeatables for monitors that no longer exist / are paused.
      for (const job of existing) {
        const monitorId = job.key?.replace(/^repeat:monitor-/, "").replace(/:.*/, "");
        if (monitorId && !wantedIds.has(monitorId)) {
          await queue.removeRepeatableByKey(job.key!);
        }
      }
    },

    async close() {
      await queue.close();
      connection.disconnect();
    },
  };
}
