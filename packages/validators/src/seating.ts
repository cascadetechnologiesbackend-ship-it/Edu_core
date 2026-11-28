import { z } from "zod";

const uuidSchema = z.string().uuid();
const dateSchema = z.string().date();

export const examRoomAllocationStatusSchema = z.enum(["DRAFT", "PUBLISHED"]);
export type ExamRoomAllocationStatus = z.infer<
  typeof examRoomAllocationStatusSchema
>;

export const examInvigilatorRoleSchema = z.enum([
  "CHIEF",
  "ASSISTANT",
  "SCRIBE_SUPERVISOR",
]);
export type ExamInvigilatorRole = z.infer<typeof examInvigilatorRoleSchema>;

export const admitCardHoldCategorySchema = z.enum([
  "FEE_DUES",
  "ATTENDANCE_BELOW_75",
  "OTHER",
]);
export type AdmitCardHoldCategory = z.infer<typeof admitCardHoldCategorySchema>;

export const attendanceCondonationStatusSchema = z.enum([
  "NONE",
  "SCHOOL_INTERNAL_APPROVED",
  "BOARD_CONDONATION_REF_LOGGED",
]);
export type AttendanceCondonationStatus = z.infer<
  typeof attendanceCondonationStatusSchema
>;

export const roomAssignmentInputSchema = z.object({
  roomId: uuidSchema,
  capacityOverride: z.number().int().min(1).max(1000).nullable().optional(),
  invigilatorIds: z.array(uuidSchema).max(20).optional().default([]),
  invigilators: z
    .array(
      z.object({
        userId: uuidSchema,
        role: examInvigilatorRoleSchema.default("ASSISTANT"),
      }),
    )
    .max(20)
    .optional(),
});
export type RoomAssignmentInput = z.infer<typeof roomAssignmentInputSchema>;

export const seatingStrategySchema = z.object({
  interleaveSections: z.boolean().default(true),
  cwsnGroundFloorFirst: z.boolean().default(true),
  seatsPerRow: z.number().int().min(1).max(20).optional().default(5),
  sortBy: z.enum(["ROLL_NUMBER", "ADMISSION_NUMBER", "NAME"]).optional().default("ROLL_NUMBER"),
});
export type SeatingStrategy = z.infer<typeof seatingStrategySchema>;

export const allocateSeatingSchema = z.object({
  examId: uuidSchema,
  scheduleId: uuidSchema,
  roomAssignments: z.array(roomAssignmentInputSchema).min(1),
  strategy: seatingStrategySchema.optional().default({}),
  excludeHeldStudents: z.boolean().optional(),
});
export type AllocateSeatingInput = z.infer<typeof allocateSeatingSchema>;

export const proposeAllocationSchema = z.object({
  examId: uuidSchema,
  scheduleId: uuidSchema,
});

export const seatingGridCopyModeSchema = z.enum(["INVIGILATOR", "NOTICE_BOARD"]);
export type SeatingGridCopyMode = z.infer<typeof seatingGridCopyModeSchema>;

export const getSeatingGridSchema = z.object({
  scheduleId: uuidSchema,
  roomId: uuidSchema.optional(),
  mode: seatingGridCopyModeSchema.optional().default("INVIGILATOR"),
});

export const recordAttendanceCondonationSchema = z.object({
  examId: uuidSchema,
  studentId: uuidSchema,
  holdId: uuidSchema.optional(),
  condonationStatus: z.enum([
    "SCHOOL_INTERNAL_APPROVED",
    "BOARD_CONDONATION_REF_LOGGED",
  ]),
  condonationRef: z.string().trim().min(2).max(120).nullable().optional(),
  condonationReason: z.string().trim().min(5).max(500),
});
export type RecordAttendanceCondonationInput = z.infer<
  typeof recordAttendanceCondonationSchema
>;

export const attendanceCutoffSettingsSchema = z.object({
  examId: uuidSchema,
  attendanceLockMode: z.enum(["OFF", "SOFT", "HARD"]).default("OFF"),
  minAttendancePct: z.coerce.number().min(0).max(100).default(75),
  excludeHeldFromSeating: z.boolean().default(false),
});
export type AttendanceCutoffSettingsInput = z.infer<
  typeof attendanceCutoffSettingsSchema
>;

export const startBulkHallTicketJobSchema = z.object({
  examId: uuidSchema,
  classId: uuidSchema,
});

export const checkSeatingConflictsSchema = z.object({
  scheduleId: uuidSchema,
  roomIds: z.array(uuidSchema).min(1),
  invigilatorIds: z.array(uuidSchema).optional().default([]),
});

export const updateStudentExamReadinessSchema = z.object({
  studentId: uuidSchema,
  effectiveFromDate: dateSchema.nullable().optional(),
  previousSchoolDaysPresent: z.number().int().min(0).max(400).optional(),
  previousSchoolWorkingDays: z.number().int().min(0).max(400).optional(),
  cwsnNeedsScribe: z.boolean().optional(),
  cwsnCompensatoryMinutesPerHour: z.number().int().min(0).max(60).optional(),
  boardRollNumber: z.string().trim().max(40).nullable().optional(),
});
