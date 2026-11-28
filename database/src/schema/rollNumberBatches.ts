// ─── Roll Number Batches Schema (WP2) ───────────────────────────────────────
// Separated from students.ts to avoid a circular runtime dependency with
// academics.ts (classes/sections).

import {
  pgTable,
  uuid,
  date,
  text,
  jsonb,
  timestamp,
  pgEnum,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";
import { schools, academicYears, users } from "./core";
import { classes, sections } from "./academics";

export const rollNumberPolicyEnum = pgEnum("roll_number_policy", [
  "ALPHABETICAL_APPEND",
  "ALPHABETICAL_RENUMBER",
]);

export const rollBatchStatusEnum = pgEnum("roll_batch_status", [
  "DRAFT",
  "APPROVED",
  "COMMITTED",
  "CANCELLED",
]);

export type RollNumberPolicy = (typeof rollNumberPolicyEnum.enumValues)[number];
export type RollBatchStatus = (typeof rollBatchStatusEnum.enumValues)[number];

export interface RollNumberBatchAssignment {
  studentId: string;
  oldRollNumber: string | null;
  newRollNumber: string;
}

export const rollNumberBatches = pgTable(
  "roll_number_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYears.id, { onDelete: "restrict" }),
    classId: uuid("class_id")
      .notNull()
      .references(() => classes.id, { onDelete: "restrict" }),
    sectionId: uuid("section_id")
      .notNull()
      .references(() => sections.id, { onDelete: "restrict" }),
    cutoffDate: date("cutoff_date").notNull(),
    policy: rollNumberPolicyEnum("policy").notNull(),
    status: rollBatchStatusEnum("status").notNull().default("DRAFT"),
    previewHash: text("preview_hash").notNull(),
    assignments: jsonb("assignments")
      .$type<RollNumberBatchAssignment[]>()
      .notNull(),
    requestedById: uuid("requested_by_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    approvedById: uuid("approved_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    committedById: uuid("committed_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    committedAt: timestamp("committed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    activeBatchUniqueIdx: uniqueIndex("roll_number_batches_active_unique")
      .on(t.schoolId, t.academicYearId, t.sectionId)
      .where(sql`${t.status} IN ('DRAFT', 'APPROVED')`),
    lookupIdx: index("roll_number_batches_lookup_idx").on(
      t.schoolId,
      t.academicYearId,
      t.sectionId,
      t.cutoffDate,
    ),
  }),
);

export const rollNumberBatchesRelations = relations(
  rollNumberBatches,
  ({ one }) => ({
    school: one(schools, {
      fields: [rollNumberBatches.schoolId],
      references: [schools.id],
    }),
    academicYear: one(academicYears, {
      fields: [rollNumberBatches.academicYearId],
      references: [academicYears.id],
    }),
    class: one(classes, {
      fields: [rollNumberBatches.classId],
      references: [classes.id],
    }),
    section: one(sections, {
      fields: [rollNumberBatches.sectionId],
      references: [sections.id],
    }),
    requestedBy: one(users, {
      fields: [rollNumberBatches.requestedById],
      references: [users.id],
    }),
    approvedBy: one(users, {
      fields: [rollNumberBatches.approvedById],
      references: [users.id],
    }),
    committedBy: one(users, {
      fields: [rollNumberBatches.committedById],
      references: [users.id],
    }),
  }),
);
