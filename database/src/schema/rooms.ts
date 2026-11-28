// ─── Rooms Master Schema (WP1) ──────────────────────────────────────────────
// Single source of truth for physical campus rooms across sections, timetables,
// and examination scheduling.
//
// Composite FK Pattern (WP1/WP4 Standard):
// `rooms_id_school_unique` on (id, school_id) enables composite tenant-safe FKs
// `(room_id, school_id) REFERENCES rooms(id, school_id) ON DELETE RESTRICT`
// on `sections`, `timetable_periods`, `exam_schedules`, and future WP4 tables
// (`exam_room_allocations`). Postgres MATCH SIMPLE allows `room_id IS NULL`
// while enforcing tenant isolation at the database layer whenever `room_id` is set.

import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  integer,
  pgEnum,
  index,
  unique,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { schools } from "./core";

// ─── Enums ────────────────────────────────────────────────────────────────────

export const schoolRoomTypeEnum = pgEnum("room_type_enum", [
  "CLASSROOM",
  "LAB",
  "HALL",
  "LIBRARY",
  "OTHER",
]);

export const labCategoryEnum = pgEnum("lab_category_enum", [
  "NONE",
  "PHYSICS",
  "CHEMISTRY",
  "BIOLOGY",
  "COMPUTER",
  "COMPOSITE",
  "VOCATIONAL",
  "LANGUAGE",
]);

export type RoomType = (typeof schoolRoomTypeEnum.enumValues)[number];
export type LabCategory = (typeof labCategoryEnum.enumValues)[number];

// ─── rooms ────────────────────────────────────────────────────────────────────

export const rooms = pgTable(
  "rooms",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    code: text("code").notNull(), // Canonicalized UPPER(TRIM(code))
    name: text("name").notNull(),
    building: text("building"),
    floor: integer("floor"),
    capacity: integer("capacity").notNull().default(30),
    roomType: schoolRoomTypeEnum("room_type").notNull().default("CLASSROOM"),
    labCategory: labCategoryEnum("lab_category").notNull().default("NONE"),
    isWheelchairAccessible: boolean("is_wheelchair_accessible")
      .notNull()
      .default(false),
    isExamUsable: boolean("is_exam_usable").notNull().default(true),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    schoolCodeUnique: unique("rooms_school_code_unique").on(t.schoolId, t.code),
    idSchoolUnique: unique("rooms_id_school_unique").on(t.id, t.schoolId),
    schoolActiveIdx: index("rooms_school_active_idx").on(t.schoolId, t.isActive),
    schoolAccessibleIdx: index("rooms_school_accessible_idx").on(
      t.schoolId,
      t.isActive,
      t.isExamUsable,
      t.isWheelchairAccessible,
      t.floor,
    ),
  }),
);

export const roomsRelations = relations(rooms, ({ one }) => ({
  school: one(schools, {
    fields: [rooms.schoolId],
    references: [schools.id],
  }),
}));

export type Room = typeof rooms.$inferSelect;
export type NewRoom = typeof rooms.$inferInsert;
