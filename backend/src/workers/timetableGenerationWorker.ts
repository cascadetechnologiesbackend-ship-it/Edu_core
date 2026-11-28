import { Queue, Worker, type Job } from "bullmq";
import { getBullMQValkeyConnection, getRedisUrl } from "../lib/redisConnection";
import { generateTimetable } from "../lib/timetableGenerator";
import { workerLogger } from "../lib/logger";
import { recordWorkerHeartbeat } from "./financeAutomation";

export const TIMETABLE_GENERATION_QUEUE = "timetable-generation";

export interface TimetableGenerationJobPayload {
  runId: string;
  schoolId: string;
  configId: string;
}

let queueInstance: Queue<TimetableGenerationJobPayload> | null = null;

export function hasTimetableRedisConfigured(): boolean {
  return Boolean(
    getRedisUrl() || process.env.VALKEY_HOST || process.env.REDIS_HOST,
  );
}

export function getTimetableGenerationQueue(): Queue<TimetableGenerationJobPayload> {
  if (!queueInstance) {
    queueInstance = new Queue<TimetableGenerationJobPayload>(
      TIMETABLE_GENERATION_QUEUE,
      {
        connection: getBullMQValkeyConnection(),
        defaultJobOptions: {
          attempts: 2,
          backoff: { type: "exponential", delay: 3000 },
          removeOnComplete: { count: 100 },
          removeOnFail: { count: 50 },
        },
      },
    );
  }
  return queueInstance;
}

export async function dispatchTimetableGenerationJob(
  payload: TimetableGenerationJobPayload,
): Promise<{ mode: "QUEUED" | "INLINE"; runId: string }> {
  if (hasTimetableRedisConfigured()) {
    try {
      const queue = getTimetableGenerationQueue();
      await queue.add(`tt-gen-${payload.runId}`, payload, {
        jobId: `tt-${payload.runId}`,
      });
      return { mode: "QUEUED", runId: payload.runId };
    } catch (err) {
      workerLogger.warn(
        `[TimetableGenerationWorker] Queue dispatch failed, falling back to inline: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    }
  }

  setImmediate(() => {
    void executeTimetableWorkerJob(payload);
  });

  return { mode: "INLINE", runId: payload.runId };
}

export async function executeTimetableWorkerJob(
  payload: TimetableGenerationJobPayload,
) {
  await recordWorkerHeartbeat("timetable-generation", "RUNNING");

  try {
    const res = await generateTimetable(
      payload.schoolId,
      payload.configId,
      payload.runId,
    );
    await recordWorkerHeartbeat("timetable-generation", "IDLE");
    return res;
  } catch (err) {
    await recordWorkerHeartbeat("timetable-generation", "FAILED");
    throw err;
  }
}

export function startTimetableGenerationWorker(): Worker<TimetableGenerationJobPayload> {
  const worker = new Worker<TimetableGenerationJobPayload>(
    TIMETABLE_GENERATION_QUEUE,
    async (job: Job<TimetableGenerationJobPayload>) => {
      return await executeTimetableWorkerJob(job.data);
    },
    {
      connection: getBullMQValkeyConnection(),
      concurrency: 2,
    },
  );

  worker.on("failed", (job, err) => {
    workerLogger.error(
      { jobId: job?.id, err },
      "[TimetableGenerationWorker] Job failed",
    );
  });

  return worker;
}
