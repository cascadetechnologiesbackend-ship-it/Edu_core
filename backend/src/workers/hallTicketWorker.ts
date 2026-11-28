/**
 * Hall Ticket Bulk ZIP Generation Worker (WP4 / R2.6–R2.9)
 *
 * Uses BullMQ when Redis/Valkey is configured, falling back to safe in-process
 * execution when Redis isn't provisioned (e.g., dev/CI/single-node runtime).
 */

import { Queue, Worker, type Job } from "bullmq";
import { getBullMQValkeyConnection, getRedisUrl } from "../lib/redisConnection";
import {
  executeBulkHallTicketRun,
  detectAndRecoverStuckHallTicketJobs,
  requeueFailedHallTicketRows,
} from "../lib/bulkGenerationEngine";
import { workerLogger } from "../lib/logger";
import { recordWorkerHeartbeat } from "./financeAutomation";

export const HALL_TICKET_QUEUE_NAME = "hall-ticket-generation";

export interface HallTicketWorkerJobPayload {
  jobId: string;
  schoolId: string;
  examId: string;
  classId: string;
  studentIds?: string[] | undefined;
  retryFailedOnly?: boolean | undefined;
  mockPdfContent?: boolean | undefined;
  asOfDate?: string | undefined;
}

let hallTicketQueueInstance: Queue<HallTicketWorkerJobPayload> | null = null;

export function hasHallTicketRedisConfigured(): boolean {
  return Boolean(
    getRedisUrl() || process.env.VALKEY_HOST || process.env.REDIS_HOST,
  );
}

export function getHallTicketQueue(): Queue<HallTicketWorkerJobPayload> {
  if (!hallTicketQueueInstance) {
    hallTicketQueueInstance = new Queue<HallTicketWorkerJobPayload>(
      HALL_TICKET_QUEUE_NAME,
      {
        connection: getBullMQValkeyConnection(),
        defaultJobOptions: {
          attempts: 3,
          backoff: { type: "exponential", delay: 5000 },
          removeOnComplete: { count: 100 },
          removeOnFail: { count: 50 },
        },
      },
    );
  }
  return hallTicketQueueInstance;
}

export async function dispatchBulkHallTicketJob(
  payload: HallTicketWorkerJobPayload,
): Promise<{ mode: "QUEUED" | "INLINE"; jobId: string }> {
  if (hasHallTicketRedisConfigured()) {
    try {
      const queue = getHallTicketQueue();
      await queue.add(`hall-ticket-${payload.jobId}`, payload, {
        jobId: `ht-${payload.jobId}`,
      });
      return { mode: "QUEUED", jobId: payload.jobId };
    } catch (err) {
      workerLogger.warn(
        `[HallTicketWorker] Queue dispatch failed, falling back to inline run: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  // Safe background inline dispatch when Redis isn't available
  setImmediate(() => {
    void (payload.retryFailedOnly
      ? requeueFailedHallTicketRows(payload.jobId, payload.schoolId, {
          mockPdfContent: payload.mockPdfContent,
          asOfDate: payload.asOfDate,
        })
      : executeBulkHallTicketRun(payload)
    ).catch((err) => {
      workerLogger.error(
        `[HallTicketWorker] Inline execution error for job ${payload.jobId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    });
  });

  return { mode: "INLINE", jobId: payload.jobId };
}

export function startHallTicketWorker() {
  const hasRedis = hasHallTicketRedisConfigured();

  recordWorkerHeartbeat(
    "educore-hall-ticket-worker",
    hasRedis ? "alive" : "idle_no_redis",
  ).catch((err) =>
    workerLogger.error(
      `[HallTicketWorker] Failed to record initial heartbeat: ${
        err instanceof Error ? err.message : String(err)
      }`,
    ),
  );

  if (!hasRedis) {
    return null;
  }

  const worker = new Worker<HallTicketWorkerJobPayload>(
    HALL_TICKET_QUEUE_NAME,
    async (job: Job<HallTicketWorkerJobPayload>) => {
      const data = job.data;
      if (data.retryFailedOnly) {
        return await requeueFailedHallTicketRows(data.jobId, data.schoolId, {
          mockPdfContent: data.mockPdfContent,
          asOfDate: data.asOfDate,
        });
      }
      return await executeBulkHallTicketRun(data);
    },
    {
      connection: getBullMQValkeyConnection(),
      concurrency: 2,
    },
  );

  worker.on("failed", async (job, err) => {
    workerLogger.error(
      `[HallTicketWorker] Job ${job?.id} failed: ${
        err instanceof Error ? err.message : String(err)
      }`,
    );
    await detectAndRecoverStuckHallTicketJobs({ timeoutMinutes: 15 }).catch(
      () => {},
    );
  });

  return worker;
}
