/**
 * Admission Waitlist Daily Expiry & Auto-Offer Worker (WP3 / R1.8)
 *
 * Expires stale admission waitlist offers where offerExpiresAt < now
 * and idempotently offers open seats to the lowest active rank per grade.
 */

import { Queue, Worker, type Job } from "bullmq";
import { getBullMQValkeyConnection, getRedisUrl } from "../lib/redisConnection";
import {
  processDailyWaitlistAcrossSchools,
  processDailyWaitlistForSchool,
} from "../lib/waitlistService";
import { recordWorkerHeartbeat } from "./financeAutomation";

export const WAITLIST_AUTOMATION_QUEUE_NAME = "waitlist-automation";

export interface WaitlistAutomationJobPayload {
  schoolId?: string | undefined;
}

let waitlistQueueInstance: Queue<WaitlistAutomationJobPayload> | null = null;

export function getWaitlistQueue(): Queue<WaitlistAutomationJobPayload> {
  if (!waitlistQueueInstance) {
    waitlistQueueInstance = new Queue<WaitlistAutomationJobPayload>(
      WAITLIST_AUTOMATION_QUEUE_NAME,
      {
        connection: getBullMQValkeyConnection(),
      },
    );
  }
  return waitlistQueueInstance;
}

export async function executeWaitlistAutomationJob(
  payload: WaitlistAutomationJobPayload = {},
  now: Date = new Date(),
) {
  if (payload.schoolId) {
    const single = await processDailyWaitlistForSchool(payload.schoolId, now);
    return {
      mode: "SINGLE_SCHOOL" as const,
      schoolsProcessed: 1,
      totalExpired: single.expiredCount,
      totalOffered: single.offeredCount,
      results: [single],
    };
  }

  const batch = await processDailyWaitlistAcrossSchools(now);
  return {
    mode: "ALL_SCHOOLS" as const,
    ...batch,
  };
}

export function startWaitlistWorker() {
  const hasRedis = Boolean(
    getRedisUrl() || process.env.VALKEY_HOST || process.env.REDIS_HOST,
  );

  recordWorkerHeartbeat(
    "educore-waitlist-worker",
    hasRedis ? "alive" : "idle_no_redis",
  ).catch((err) =>
    console.error("[WaitlistWorker] Failed to record initial heartbeat:", err),
  );

  if (!hasRedis) {
    return null;
  }

  const worker = new Worker<WaitlistAutomationJobPayload>(
    WAITLIST_AUTOMATION_QUEUE_NAME,
    async (job: Job<WaitlistAutomationJobPayload>) => {
      const outcome = await executeWaitlistAutomationJob(job.data ?? {});
      await recordWorkerHeartbeat("educore-waitlist-worker", "alive").catch(
        () => {},
      );
      return outcome;
    },
    {
      connection: getBullMQValkeyConnection(),
      concurrency: 1,
    },
  );

  worker.on("failed", (job, err) => {
    console.error(`[WaitlistWorker] Job ${job?.id} failed:`, err);
  });

  return worker;
}
