import {
  pgTable,
  uuid,
  text,
  jsonb,
  bigint,
  integer,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";
import { schools, users } from "./core";
import { rolloverRuns } from "./academics";

export type DataExportMode = "SAFE" | "FULL";
export type DataExportStatus =
  | "PENDING_APPROVAL"
  | "QUEUED"
  | "RUNNING"
  | "VERIFYING"
  | "COMPLETED"
  | "PARTIAL"
  | "FAILED"
  | "EXPIRED";

export const dataExportJobs = pgTable(
  "data_export_jobs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    requestedById: uuid("requested_by_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    approvedById: uuid("approved_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    mode: text("mode").$type<DataExportMode>().notNull().default("SAFE"),
    purpose: text("purpose")
      .notNull()
      .default("school archive and portability"),
    scopeYears: jsonb("scope_years")
      .$type<"ALL" | string[]>()
      .notNull()
      .default("ALL"),
    status: text("status")
      .$type<DataExportStatus>()
      .notNull()
      .default("PENDING_APPROVAL"),
    attemptCount: integer("attempt_count").notNull().default(0),
    currentModule: text("current_module"),
    moduleProgress: jsonb("module_progress")
      .$type<
        Record<
          string,
          {
            status: "PENDING" | "DONE" | "FAILED";
            rowCount: number;
            cursor?: string | null;
            updatedAt: string;
          }
        >
      >()
      .notNull()
      .default({}),
    estimateJson: jsonb("estimate_json").$type<Record<string, number>>(),
    manifestJson: jsonb("manifest_json").$type<Record<string, unknown>>(),
    verificationReport: jsonb("verification_report").$type<{
      verifiedAt: string;
      discrepancies: Array<{
        module: string;
        table: string;
        expectedDbCount: number;
        exportedCount: number;
        delta: number;
      }>;
      totalDiscrepancies: number;
    }>(),
    checksumSha256: text("checksum_sha256"),
    s3Key: text("s3_key"),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }),
    workerLockToken: text("worker_lock_token"),
    workerHeartbeatAt: timestamp("worker_heartbeat_at", { withTimezone: true }),
    errorMessage: text("error_message"),
    expiresAt: timestamp("expires_at", { withTimezone: true })
      .notNull()
      .default(sql`now() + interval '7 days'`),
    expiredAt: timestamp("expired_at", { withTimezone: true }),
    rolloverRunId: uuid("rollover_run_id").references(() => rolloverRuns.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    activeSchoolUidx: uniqueIndex("data_export_jobs_active_school_uidx")
      .on(table.schoolId)
      .where(sql`${table.status} IN ('QUEUED', 'RUNNING', 'VERIFYING')`),
  }),
);

export const dataExportJobsRelations = relations(dataExportJobs, ({ one }) => ({
  school: one(schools, {
    fields: [dataExportJobs.schoolId],
    references: [schools.id],
  }),
  requestedBy: one(users, {
    fields: [dataExportJobs.requestedById],
    references: [users.id],
    relationName: "dataExportRequester",
  }),
  approvedBy: one(users, {
    fields: [dataExportJobs.approvedById],
    references: [users.id],
    relationName: "dataExportApprover",
  }),
  rolloverRun: one(rolloverRuns, {
    fields: [dataExportJobs.rolloverRunId],
    references: [rolloverRuns.id],
  }),
}));
