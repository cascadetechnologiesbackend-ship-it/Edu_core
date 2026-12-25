// ─── Students Schema ─────────────────────────────────────────────────────────
// Tables: students, student_family_members, student_medical_records,
//         student_class_history, student_documents, alumni

import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  timestamp,
  date,
  jsonb,
  pgEnum,
  index,
  unique,
  uniqueIndex,
  bigint,
  numeric,
} from "drizzle-orm/pg-core";
import { relations, sql } from "drizzle-orm";
import { schools, academicYears, users } from "./core";

// ─── Enums ────────────────────────────────────────────────────────────────────

export const genderEnum = pgEnum("gender", ["MALE", "FEMALE", "OTHER"]);

export const categoryEnum = pgEnum("category", [
  "GENERAL",
  "SC",
  "ST",
  "OBC",
  "EWS",
]);

export const bloodGroupEnum = pgEnum("blood_group", [
  "A_POSITIVE",
  "A_NEGATIVE",
  "B_POSITIVE",
  "B_NEGATIVE",
  "AB_POSITIVE",
  "AB_NEGATIVE",
  "O_POSITIVE",
  "O_NEGATIVE",
]);

export const gradeLevelEnum = pgEnum("grade_level", [
  "NURSERY",
  "LKG",
  "UKG",
  "CLASS_1",
  "CLASS_2",
  "CLASS_3",
  "CLASS_4",
  "CLASS_5",
  "CLASS_6",
  "CLASS_7",
  "CLASS_8",
  "CLASS_9",
  "CLASS_10",
  "CLASS_11",
  "CLASS_12",
]);

export const familyRelationEnum = pgEnum("family_relation", [
  "FATHER",
  "MOTHER",
  "GUARDIAN",
  "SIBLING",
  "GRANDPARENT",
]);

export const penStatusEnum = pgEnum("pen_status", [
  "MISSING",
  "PENDING_SDMS_IMPORT",
  "VERIFIED",
  "DUPLICATE_FLAGGED",
]);

export const rollNumberStatusEnum = pgEnum("roll_number_status", [
  "PROVISIONAL",
  "FINAL",
]);

export const apaarIdStatusEnum = pgEnum("apaar_id_status", [
  "NOT_REQUESTED",
  "PENDING",
  "CONSENT_PENDING",
  "CONSENT_REFUSED",
  "DEMOGRAPHIC_MISMATCH",
  "PENDING_UDISE",
  "GENERATED",
  "MANUAL_OVERRIDE",
  "NOGEN",
  "WITHDRAWN",
  "FAILED",
]);

export const apaarConsentStatusEnum = pgEnum("apaar_consent_status", [
  "NOT_COLLECTED",
  "GRANTED",
  "OPTED_OUT",
]);

export const studentAdmissionTypeEnum = pgEnum("student_admission_type", [
  "FRESH",
  "TRANSFER",
]);

export const udiseTransferStatusEnum = pgEnum("udise_transfer_status", [
  "NOT_APPLICABLE",
  "WAITING_PREVIOUS_SCHOOL_DROPBOX",
  "READY_FOR_IMPORT",
  "IMPORTED_IN_UDISE",
]);

export type PenStatus = (typeof penStatusEnum.enumValues)[number];
export type RollNumberStatus = (typeof rollNumberStatusEnum.enumValues)[number];
export type ApaarIdStatus = (typeof apaarIdStatusEnum.enumValues)[number];
export type ApaarConsentStatus = (typeof apaarConsentStatusEnum.enumValues)[number];
export type StudentAdmissionType = (typeof studentAdmissionTypeEnum.enumValues)[number];
export type UdiseTransferStatus = (typeof udiseTransferStatusEnum.enumValues)[number];

// ─── students ─────────────────────────────────────────────────────────────────

export const students = pgTable(
  "students",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYears.id, { onDelete: "restrict" }),
    admissionNumber: text("admission_number").notNull(),
    // Personal — PII encrypted at application layer
    firstNameEncrypted: text("first_name_encrypted").notNull(),
    middleNameEncrypted: text("middle_name_encrypted"),
    lastNameEncrypted: text("last_name_encrypted").notNull(),
    // Non-PII searchable fields (hashed for lookup)
    firstNameSearchHash: text("first_name_search_hash"), // HMAC for search
    lastNameSearchHash: text("last_name_search_hash"),
    namePrefixHashes: text("name_prefix_hashes")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    dateOfBirth: timestamp("date_of_birth", { withTimezone: true }).notNull(),
    gender: genderEnum("gender").notNull(),
    bloodGroup: bloodGroupEnum("blood_group"),
    category: categoryEnum("category").notNull(),
    motherTongue: text("mother_tongue"),
    religion: text("religion"),
    nationality: text("nationality").notNull().default("Indian"),
    // Address & Location (non-PII plaintext for regional analytics/filtering)
    state: text("state"),
    district: text("district"),
    pincode: text("pincode"),
    // Aadhaar — last 4 digits ONLY (DPDP mandatory); N/D/G parity copies AES-256-GCM encrypted
    hasAadhaar: boolean("has_aadhaar").notNull().default(false),
    aadhaarLast4: text("aadhaar_last4"), // "1234" only — NEVER full number
    nameAsPerAadhaar: text("name_as_per_aadhaar"), // AES-256-GCM encrypted (v2/v3)
    dobAsPerAadhaar: text("dob_as_per_aadhaar"), // AES-256-GCM encrypted YYYY-MM-DD (v2/v3)
    genderAsPerAadhaar: genderEnum("gender_as_per_aadhaar"),
    penNumber: text("pen_number"), // 11-digit UDISE+ Permanent Education Number (unique per school)
    penStatus: penStatusEnum("pen_status").notNull().default("MISSING"),
    stateStudentCode: text("state_student_code"),
    aadhaarNameMatch: boolean("aadhaar_name_match"),
    aadhaarDobMatch: boolean("aadhaar_dob_match"),
    aadhaarGenderMatch: boolean("aadhaar_gender_match"),
    udiseEnrolledUnder: text("udise_enrolled_under"),
    sdmsProfileSyncAt: timestamp("sdms_profile_sync_at", { withTimezone: true }),
    apaarId: text("apaar_id"), // 12-digit Academic Bank of Credits / APAAR ID
    studentIdentifier: text("student_identifier"), // Institutional scheme ID (e.g. STU-2026-0001)
    rollNumberStatus: rollNumberStatusEnum("roll_number_status")
      .notNull()
      .default("PROVISIONAL"),
    apaarIdStatus: apaarIdStatusEnum("apaar_id_status")
      .notNull()
      .default("NOT_REQUESTED"),
    apaarConsentStatus: apaarConsentStatusEnum("apaar_consent_status")
      .notNull()
      .default("NOT_COLLECTED"),
    apaarConsentDate: timestamp("apaar_consent_date", { withTimezone: true }),
    apaarConsentFormUrl: text("apaar_consent_form_url"),
    apaarRequestedAt: timestamp("apaar_requested_at", { withTimezone: true }),
    apaarRequestedById: uuid("apaar_requested_by_id"),
    apaarVerifiedById: uuid("apaar_verified_by_id"),
    apaarNotes: text("apaar_notes"),
    // Photo (S3 signed URL — not stored directly)
    photoS3Key: text("photo_s3_key"),
    // Class assignment (denormalised for performance — canonical in student_class_history)
    currentClassId: uuid("current_class_id"),
    currentSectionId: uuid("current_section_id"),
    streamId: uuid("stream_id"),
    rollNumber: text("roll_number"),
    // Admission
    admissionDate: timestamp("admission_date", {
      withTimezone: true,
    }).notNull(),
    admissionApplicationId: uuid("admission_application_id"),
    admissionType: studentAdmissionTypeEnum("admission_type")
      .notNull()
      .default("FRESH"),
    previousSchool: text("previous_school"),
    previousSchoolUdiseCode: text("previous_school_udise_code"),
    previousTcNumber: text("previous_tc_number"),
    previousTcDate: date("previous_tc_date"),
    udiseTransferStatus: udiseTransferStatusEnum("udise_transfer_status")
      .notNull()
      .default("NOT_APPLICABLE"),
    rteApplicant: boolean("rte_applicant").notNull().default(false),
    optInTransport: boolean("opt_in_transport").notNull().default(false),
    optInHostel: boolean("opt_in_hostel").notNull().default(false),
    isCwsn: boolean("is_cwsn").notNull().default(false),
    cwsnNeedsScribe: boolean("cwsn_needs_scribe").notNull().default(false),
    cwsnCompensatoryMinutesPerHour: integer("cwsn_compensatory_minutes_per_hour")
      .notNull()
      .default(0),
    effectiveFromDate: date("effective_from_date"),
    previousSchoolDaysPresent: integer("previous_school_days_present")
      .notNull()
      .default(0),
    previousSchoolWorkingDays: integer("previous_school_working_days")
      .notNull()
      .default(0),
    boardRollNumber: text("board_roll_number"),
    // Linked user account (for student login)
    userId: uuid("user_id"),
    // Primary parent/guardian user
    primaryParentUserId: uuid("primary_parent_user_id"),
    // Status
    isActive: boolean("is_active").notNull().default(true),
    legalHold: boolean("legal_hold").notNull().default(false),
    leavingDate: timestamp("leaving_date", { withTimezone: true }),
    leavingReason: text("leaving_reason"),
    // Timestamps
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    admissionNumberUnique: unique("students_admission_number_unique").on(
      t.schoolId,
      t.admissionNumber,
    ),
    schoolYearIdx: index("students_school_year_idx").on(
      t.schoolId,
      t.academicYearId,
    ),
    schoolIdx: index("students_school_idx").on(t.schoolId),
    classIdx: index("students_class_idx").on(
      t.currentClassId,
      t.currentSectionId,
    ),
    searchIdx: index("students_search_idx").on(
      t.firstNameSearchHash,
      t.lastNameSearchHash,
    ),
    schoolFirstNameSearchIdx: index("students_school_first_name_search_hash_idx").on(
      t.schoolId,
      t.firstNameSearchHash,
    ),
    schoolLastNameSearchIdx: index("students_school_last_name_search_hash_idx").on(
      t.schoolId,
      t.lastNameSearchHash,
    ),
    schoolAdmissionNumberIdx: index("students_school_admission_number_idx").on(
      t.schoolId,
      t.admissionNumber,
    ),
    schoolRollIdx: index("students_school_roll_number_idx").on(
      t.schoolId,
      t.rollNumber,
    ),
    schoolStudentIdentifierUnique: uniqueIndex(
      "students_school_student_identifier_unique",
    )
      .on(t.schoolId, t.studentIdentifier)
      .where(sql`${t.studentIdentifier} IS NOT NULL`),
    schoolPenUnique: uniqueIndex("students_school_pen_unique")
      .on(t.schoolId, t.penNumber)
      .where(sql`${t.penNumber} IS NOT NULL`),
    schoolApaarUnique: uniqueIndex("students_school_apaar_unique")
      .on(t.schoolId, t.apaarId)
      .where(sql`${t.apaarId} IS NOT NULL AND ${t.apaarId} <> '' AND ${t.deletedAt} IS NULL`),
    schoolCreatedIdx: index("students_school_created_idx").on(
      t.schoolId,
      t.createdAt,
    ),
  }),
);

// ─── student_family_members ───────────────────────────────────────────────────

export const studentFamilyMembers = pgTable(
  "student_family_members",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    relation: familyRelationEnum("relation").notNull(),
    // PII — AES-256 encrypted
    nameEncrypted: text("name_encrypted").notNull(),
    mobileEncrypted: text("mobile_encrypted"),
    emailEncrypted: text("email_encrypted"),
    mobileSearchHash: text("mobile_search_hash"),
    emailSearchHash: text("email_search_hash"),
    occupationEncrypted: text("occupation_encrypted"),
    aadhaarLast4: text("aadhaar_last4"), // last 4 only — NEVER full
    // Linked user account
    userId: uuid("user_id"),
    // Emergency contact
    isEmergencyContact: boolean("is_emergency_contact")
      .notNull()
      .default(false),
    isPrimaryContact: boolean("is_primary_contact").notNull().default(false),
    // Consent authority
    hasConsentAuthority: boolean("has_consent_authority")
      .notNull()
      .default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    studentIdx: index("student_family_members_student_idx").on(t.studentId),
    schoolIdx: index("student_family_members_school_idx").on(t.schoolId),
    mobileHashIdx: index("student_family_members_mobile_hash_idx").on(
      t.schoolId,
      t.mobileSearchHash,
    ),
    emailHashIdx: index("student_family_members_email_hash_idx").on(
      t.schoolId,
      t.emailSearchHash,
    ),
  }),
);

// ─── student_medical_records ──────────────────────────────────────────────────
// ACCESS RESTRICTED: School Admin + Medical Staff only
// Requires consent purpose: "health_records"

export const studentMedicalRecords = pgTable(
  "student_medical_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    // All fields AES-256 encrypted — health data is sensitive PII
    allergiesEncrypted: text("allergies_encrypted"),
    disabilitiesEncrypted: text("disabilities_encrypted"),
    currentMedicationsEncrypted: text("current_medications_encrypted"),
    medicalConditionsEncrypted: text("medical_conditions_encrypted"),
    doctorNameEncrypted: text("doctor_name_encrypted"),
    doctorContactEncrypted: text("doctor_contact_encrypted"),
    emergencyNotes: text("emergency_notes_encrypted"),
    lastUpdatedById: uuid("last_updated_by_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    studentUnique: unique("student_medical_records_student_unique").on(
      t.studentId,
    ),
    schoolIdx: index("student_medical_records_school_idx").on(t.schoolId),
  }),
);

// ─── student_class_history ────────────────────────────────────────────────────

export const udiseProgressionStatusEnum = pgEnum("udise_progression_status", [
  "PROMOTED_BY_EXAM",
  "NOT_PROMOTED_REPEATER",
  "PROMOTED_WITHOUT_EXAM",
  "NOT_PROMOTED_ABSENCE",
  "NOT_PROMOTED_COMPARTMENT",
  "PROMOTED_PROVISIONALLY_COMPARTMENT",
  "DISCONTINUED_BEFORE_EXAM",
  "REPEATER_BY_CHOICE",
  "LEFT_WITH_TC",
]);

export const studentClassHistory = pgTable(
  "student_class_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYears.id, { onDelete: "restrict" }),
    classId: uuid("class_id").notNull(),
    sectionId: uuid("section_id").notNull(),
    rollNumber: text("roll_number"),
    promotionStatus: text("promotion_status"), // "PROMOTED", "DETAINED", "TRANSFERRED"
    udiseProgressionStatus: udiseProgressionStatusEnum(
      "udise_progression_status",
    ),
    attendanceDaysInSession: integer("attendance_days_in_session"),
    finalMarksPercentage: numeric("final_marks_percentage", {
      precision: 5,
      scale: 2,
    }),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    studentYearUnique: unique("student_class_history_unique").on(
      t.studentId,
      t.academicYearId,
    ),
    studentIdx: index("student_class_history_student_idx").on(t.studentId),
    schoolYearIdx: index("student_class_history_school_year_idx").on(
      t.schoolId,
      t.academicYearId,
    ),
  }),
);

// ─── student_documents ────────────────────────────────────────────────────────

export const studentDocuments = pgTable(
  "student_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    documentType: text("document_type").notNull(), // "BIRTH_CERTIFICATE", "TC", "AADHAAR_PHOTO", "VACCINATION"
    s3Key: text("s3_key").notNull(), // Private S3 key — never public URL
    originalFileName: text("original_filename").notNull(),
    mimeType: text("mime_type").notNull(),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }).notNull(),
    uploadedById: uuid("uploaded_by_id").notNull(),
    isVerified: boolean("is_verified").notNull().default(false),
    verifiedById: uuid("verified_by_id"),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    studentIdx: index("student_documents_student_idx").on(t.studentId),
    schoolIdx: index("student_documents_school_idx").on(t.schoolId),
  }),
);

// ─── alumni ───────────────────────────────────────────────────────────────────

export const alumni = pgTable(
  "alumni",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    graduationYear: text("graduation_year").notNull(),
    // Contact for alumni tracking — consent required ("alumni_data" purpose)
    contactEmailEncrypted: text("contact_email_encrypted"),
    contactMobileEncrypted: text("contact_mobile_encrypted"),
    currentInstitution: text("current_institution"),
    notes: text("notes"),
    consentGiven: boolean("consent_given").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (t) => ({
    studentUnique: unique("alumni_student_unique").on(t.studentId),
    schoolIdx: index("alumni_school_idx").on(t.schoolId),
  }),
);

// ─── Relations ────────────────────────────────────────────────────────────────

export const studentsRelations = relations(students, ({ one, many }) => ({
  school: one(schools, {
    fields: [students.schoolId],
    references: [schools.id],
  }),
  academicYear: one(academicYears, {
    fields: [students.academicYearId],
    references: [academicYears.id],
  }),
  familyMembers: many(studentFamilyMembers),
  medicalRecord: one(studentMedicalRecords),
  classHistory: many(studentClassHistory),
  documents: many(studentDocuments),
  alumni: one(alumni),
}));

export const studentFamilyMembersRelations = relations(
  studentFamilyMembers,
  ({ one }) => ({
    student: one(students, {
      fields: [studentFamilyMembers.studentId],
      references: [students.id],
    }),
    school: one(schools, {
      fields: [studentFamilyMembers.schoolId],
      references: [schools.id],
    }),
  }),
);

export const studentMedicalRecordsRelations = relations(
  studentMedicalRecords,
  ({ one }) => ({
    student: one(students, {
      fields: [studentMedicalRecords.studentId],
      references: [students.id],
    }),
    school: one(schools, {
      fields: [studentMedicalRecords.schoolId],
      references: [schools.id],
    }),
  }),
);

export const studentClassHistoryRelations = relations(
  studentClassHistory,
  ({ one }) => ({
    student: one(students, {
      fields: [studentClassHistory.studentId],
      references: [students.id],
    }),
    school: one(schools, {
      fields: [studentClassHistory.schoolId],
      references: [schools.id],
    }),
    academicYear: one(academicYears, {
      fields: [studentClassHistory.academicYearId],
      references: [academicYears.id],
    }),
  }),
);

export const studentDocumentsRelations = relations(
  studentDocuments,
  ({ one }) => ({
    student: one(students, {
      fields: [studentDocuments.studentId],
      references: [students.id],
    }),
    school: one(schools, {
      fields: [studentDocuments.schoolId],
      references: [schools.id],
    }),
  }),
);

export const alumniRelations = relations(alumni, ({ one }) => ({
  student: one(students, {
    fields: [alumni.studentId],
    references: [students.id],
  }),
  school: one(schools, { fields: [alumni.schoolId], references: [schools.id] }),
}));

// ─── Enums for Document Requests & Profile Changes (Phase P15) ─────────────────

export const studentDocumentRequestStatusEnum = pgEnum("student_document_request_status", [
  "REQUESTED",
  "SUBMITTED",
  "VERIFIED",
  "REJECTED",
  "EXPIRED",
]);

export const profileChangeRequestStatusEnum = pgEnum("profile_change_request_status", [
  "PENDING",
  "APPLIED",
  "REJECTED",
]);

// ─── student_document_requests (Workflow OP6, AC-P24) ──────────────────────────

export const studentDocumentRequests = pgTable(
  "student_document_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "cascade" }),
    documentType: text("document_type").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    requestedByUserId: uuid("requested_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    dueAt: timestamp("due_at", { withTimezone: true }),
    status: studentDocumentRequestStatusEnum("status").notNull().default("REQUESTED"),
    submittedS3Key: text("submitted_s3_key"),
    originalFileName: text("original_filename"),
    mimeType: text("mime_type"),
    fileSizeBytes: bigint("file_size_bytes", { mode: "number" }),
    verificationNote: text("verification_note"),
    verifiedByUserId: uuid("verified_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    verifiedAt: timestamp("verified_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    studentStatusIdx: index("doc_req_student_status_idx").on(t.studentId, t.status),
    schoolStatusDueIdx: index("doc_req_school_status_due_idx").on(t.schoolId, t.status, t.dueAt),
    expiresIdx: index("doc_req_expires_idx").on(t.expiresAt),
  })
);

// ─── profile_change_requests (Workflow OP10) ───────────────────────────────────

export const profileChangeRequests = pgTable(
  "profile_change_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "cascade" }),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "cascade" }),
    parentUserId: uuid("parent_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    field: text("field").notNull(),
    oldValueEncrypted: text("old_value_encrypted"),
    newValueEncrypted: text("new_value_encrypted").notNull(),
    status: profileChangeRequestStatusEnum("status").notNull().default("PENDING"),
    verifiedByUserId: uuid("verified_by_user_id").references(() => users.id, {
      onDelete: "set null",
    }),
    verificationNote: text("verification_note"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
  },
  (t) => ({
    studentStatusIdx: index("profile_change_student_status_idx").on(t.studentId, t.status),
    schoolStatusIdx: index("profile_change_school_status_idx").on(t.schoolId, t.status),
    parentIdx: index("profile_change_parent_idx").on(t.parentUserId),
  })
);

// ─── student_exit_requests ───────────────────────────────────────────────────

export const exitTypeEnum = pgEnum("exit_type", [
  "TRANSFER",
  "GRADUATION",
  "DROPOUT",
  "DECEASED",
  "EXPULSION",
]);

export const exitRequestStatusEnum = pgEnum("exit_request_status", [
  "DRAFT",
  "FEES_CHECKED",
  "TC_PREPARED",
  "TC_ISSUED",
  "CANCELLED",
]);

export const tcDuesPolicyEnum = pgEnum("tc_dues_policy", [
  "STATUTORY_NON_BLOCKING",
  "HARD_BLOCK",
]);

export const tcPromotionStatusEnum = pgEnum("tc_promotion_status", [
  "PROMOTED",
  "DETAINED",
  "COMPLETING",
]);

export const tcConductGradeEnum = pgEnum("tc_conduct_grade", [
  "A",
  "B",
  "C",
  "D",
]);

export type ExitType = (typeof exitTypeEnum.enumValues)[number];
export type ExitRequestStatus = (typeof exitRequestStatusEnum.enumValues)[number];
export type TcDuesPolicy = (typeof tcDuesPolicyEnum.enumValues)[number];
export type TcPromotionStatus = (typeof tcPromotionStatusEnum.enumValues)[number];
export type TcConductGrade = (typeof tcConductGradeEnum.enumValues)[number];

export const studentExitRequests = pgTable(
  "student_exit_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    academicYearId: uuid("academic_year_id").references(
      () => academicYears.id,
      { onDelete: "restrict" },
    ),
    exitType: exitTypeEnum("exit_type").notNull(),
    requestedDate: date("requested_date").notNull().default(sql`CURRENT_DATE`),
    effectiveLeavingDate: date("effective_leaving_date").notNull(),
    reason: text("reason").notNull(),
    tcDuesPolicy: tcDuesPolicyEnum("tc_dues_policy")
      .notNull()
      .default("STATUTORY_NON_BLOCKING"),
    outstandingFeesPaise: bigint("outstanding_fees_paise", { mode: "bigint" })
      .notNull()
      .default(0n),
    feeCapApplied: boolean("fee_cap_applied").notNull().default(false),
    preparedById: uuid("prepared_by_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    checkedById: uuid("checked_by_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    status: exitRequestStatusEnum("status").notNull().default("DRAFT"),
    scholarRegisterEntryId: uuid("scholar_register_entry_id"),
    libraryNoc: boolean("library_noc").notNull().default(false),
    transportNoc: boolean("transport_noc").notNull().default(false),
    hostelNoc: boolean("hostel_noc").notNull().default(false),
    cancelledById: uuid("cancelled_by_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancellationReason: text("cancellation_reason"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    exitRequestsStudentStatusIdx: index("exit_requests_student_status_idx").on(
      t.schoolId,
      t.studentId,
      t.status,
    ),
    exitRequestsSchoolIdx: index("exit_requests_school_idx").on(t.schoolId),
  }),
);

// ─── scholar_register_entries ─────────────────────────────────────────────────
// 23-field statutory scholar register (Govt of India format)

export const scholarRegisterEntries = pgTable(
  "scholar_register_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    // Serial number — school-scoped atomic counter via school_counters
    serialNumber: integer("serial_number").notNull(),
    // Admission fields
    admissionDate: date("admission_date").notNull(),
    classAtAdmission: text("class_at_admission").notNull(),
    // Personal fields (PII — application-layer AES-256 encryption)
    nameEncrypted: text("name_encrypted").notNull(),
    fatherNameEncrypted: text("father_name_encrypted"),
    motherNameEncrypted: text("mother_name_encrypted"),
    dateOfBirth: date("date_of_birth").notNull(),
    gender: text("gender").notNull(),
    category: text("category"),
    religion: text("religion"),
    motherTongue: text("mother_tongue"),
    nationality: text("nationality").notNull().default("Indian"),
    // Identity
    penNumber: text("pen_number"),
    aadhaarLast4: text("aadhaar_last4"),
    udiseSocialCategory: text("udise_social_category"),
    // Academic progression (per-year JSONB array)
    classesAttended: jsonb("classes_attended").notNull().default(sql`'[]'::jsonb`),
    promotedToClass: text("promoted_to_class"),
    lastClassAttended: text("last_class_attended"),
    // Exit fields (populated on TC issuance)
    leavingDate: date("leaving_date"),
    leavingReason: text("leaving_reason"),
    leavingClass: text("leaving_class"),
    leavingRemarks: text("leaving_remarks"),
    conductRemarks: text("conduct_remarks"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    scholarRegisterStudentUnique: uniqueIndex(
      "scholar_register_student_unique",
    ).on(t.schoolId, t.studentId),
    scholarRegisterSchoolIdx: index("scholar_register_school_idx").on(
      t.schoolId,
    ),
  }),
);

// ─── transfer_certificates ───────────────────────────────────────────────────

export const transferCertificates = pgTable(
  "transfer_certificates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    exitRequestId: uuid("exit_request_id")
      .notNull()
      .references(() => studentExitRequests.id, { onDelete: "restrict" }),
    // TC-YYYY-NNNN — fresh serial for each issue/duplicate
    tcNumber: text("tc_number").notNull(),
    // 32-char HMAC-SHA256 hex for QR scan; never stored plain-text elsewhere
    verificationHash: text("verification_hash").notNull(),
    issueDate: date("issue_date").notNull().default(sql`CURRENT_DATE`),
    academicYear: text("academic_year").notNull(),
    classAtLeaving: text("class_at_leaving").notNull(),
    sectionAtLeaving: text("section_at_leaving"),
    // 23 TC statutory fields
    conductGrade: tcConductGradeEnum("conduct_grade"),
    attendanceWorkingDays: integer("attendance_working_days"),
    attendancePresentDays: integer("attendance_present_days"),
    promotionStatus: tcPromotionStatusEnum("promotion_status"),
    feesPaidUpToDate: date("fees_paid_up_to_date"),
    duesCleared: boolean("dues_cleared").notNull().default(false),
    tcDuesPolicyNote: text("tc_dues_policy_note"),
    // WP12a fields — "UNKNOWN" if board_profiles not yet configured
    boardAffiliationCode: text("board_affiliation_code")
      .notNull()
      .default("UNKNOWN"),
    udiseSchoolCode: text("udise_school_code").notNull().default("UNKNOWN"),
    // UDISE+ Dropbox release tracking (required for new school to import PEN)
    udiseDropboxReleased: boolean("udise_dropbox_released").notNull().default(false),
    udiseDropboxReleasedAt: timestamp("udise_dropbox_released_at", { withTimezone: true }),
    // Maker-checker + principal
    preparedById: uuid("prepared_by_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    checkedById: uuid("checked_by_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    issuedByPrincipalId: uuid("issued_by_principal_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    // Duplicate handling
    isDuplicate: boolean("is_duplicate").notNull().default(false),
    originalTcId: uuid("original_tc_id"),
    // PDF
    pdfS3Key: text("pdf_s3_key"),
    pdfGeneratedAt: timestamp("pdf_generated_at", { withTimezone: true }),
    // Revocation
    isRevoked: boolean("is_revoked").notNull().default(false),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revocationReason: text("revocation_reason"),
    revokedById: uuid("revoked_by_id").references(() => users.id, {
      onDelete: "restrict",
    }),
    // Public portal
    publicVerificationEnabled: boolean("public_verification_enabled")
      .notNull()
      .default(true),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    tcVerificationHashIdx: uniqueIndex("tc_verification_hash_idx").on(
      t.verificationHash,
    ),
    tcNumberSchoolUnique: uniqueIndex("tc_number_school_unique").on(
      t.schoolId,
      t.tcNumber,
    ),
    transferCertificatesSchoolIdx: index("transfer_certificates_school_idx").on(
      t.schoolId,
      t.studentId,
    ),
    transferCertificatesExitRequestIdx: index(
      "transfer_certificates_exit_request_idx",
    ).on(t.exitRequestId),
  }),
);

// ─── tc_verification_lookups (platform-scoped — rate-limiting log) ────────────
// No school_id RLS — this is platform-level rate-limiting infrastructure.

export const tcVerificationLookups = pgTable(
  "tc_verification_lookups",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id").notNull(),
    tcNumber: text("tc_number"),
    lookupMethod: text("lookup_method").notNull().default("HASH"),
    result: text("result").notNull().default("NOT_FOUND"),
    clientIp: text("client_ip"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    tcVerificationLookupsIpIdx: index("tc_verification_lookups_ip_idx").on(
      t.clientIp,
      t.createdAt,
    ),
    tcVerificationLookupsSchoolIdx: index(
      "tc_verification_lookups_school_idx",
    ).on(t.schoolId),
  }),
);

// ─── Relations ─────────────────────────────────────────────────────────────────

export const studentDocumentRequestsRelations = relations(
  studentDocumentRequests,
  ({ one }) => ({
    school: one(schools, {
      fields: [studentDocumentRequests.schoolId],
      references: [schools.id],
    }),
    student: one(students, {
      fields: [studentDocumentRequests.studentId],
      references: [students.id],
    }),
    requestedByUser: one(users, {
      fields: [studentDocumentRequests.requestedByUserId],
      references: [users.id],
    }),
    verifiedByUser: one(users, {
      fields: [studentDocumentRequests.verifiedByUserId],
      references: [users.id],
    }),
  })
);

export const profileChangeRequestsRelations = relations(
  profileChangeRequests,
  ({ one }) => ({
    school: one(schools, {
      fields: [profileChangeRequests.schoolId],
      references: [schools.id],
    }),
    student: one(students, {
      fields: [profileChangeRequests.studentId],
      references: [students.id],
    }),
    parentUser: one(users, {
      fields: [profileChangeRequests.parentUserId],
      references: [users.id],
    }),
    verifiedByUser: one(users, {
      fields: [profileChangeRequests.verifiedByUserId],
      references: [users.id],
    }),
  })
);

export const studentExitRequestsRelations = relations(
  studentExitRequests,
  ({ one, many }) => ({
    school: one(schools, {
      fields: [studentExitRequests.schoolId],
      references: [schools.id],
    }),
    student: one(students, {
      fields: [studentExitRequests.studentId],
      references: [students.id],
    }),
    preparedByUser: one(users, {
      fields: [studentExitRequests.preparedById],
      references: [users.id],
    }),
    checkedByUser: one(users, {
      fields: [studentExitRequests.checkedById],
      references: [users.id],
    }),
    scholarRegisterEntry: one(scholarRegisterEntries, {
      fields: [studentExitRequests.scholarRegisterEntryId],
      references: [scholarRegisterEntries.id],
    }),
    transferCertificates: many(transferCertificates),
  })
);

export const scholarRegisterEntriesRelations = relations(
  scholarRegisterEntries,
  ({ one }) => ({
    school: one(schools, {
      fields: [scholarRegisterEntries.schoolId],
      references: [schools.id],
    }),
    student: one(students, {
      fields: [scholarRegisterEntries.studentId],
      references: [students.id],
    }),
  })
);

export const transferCertificatesRelations = relations(
  transferCertificates,
  ({ one }) => ({
    school: one(schools, {
      fields: [transferCertificates.schoolId],
      references: [schools.id],
    }),
    student: one(students, {
      fields: [transferCertificates.studentId],
      references: [students.id],
    }),
    exitRequest: one(studentExitRequests, {
      fields: [transferCertificates.exitRequestId],
      references: [studentExitRequests.id],
    }),
    preparedByUser: one(users, {
      fields: [transferCertificates.preparedById],
      references: [users.id],
    }),
    checkedByUser: one(users, {
      fields: [transferCertificates.checkedById],
      references: [users.id],
    }),
    issuedByPrincipal: one(users, {
      fields: [transferCertificates.issuedByPrincipalId],
      references: [users.id],
    }),
  })
);

// ─── WP12c: student_sdms_facilities & dp_core_tracker ─────────────────────────

export const dpCoreComponentEnum = pgEnum("dp_core_component", [
  "TOK",
  "EE",
  "CAS",
]);

export const studentSdmsFacilities = pgTable(
  "student_sdms_facilities",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "cascade" }),
    cwsnImpairmentCode: text("cwsn_impairment_code"),
    disabilityPercentage: integer("disability_percentage"),
    sldScreened: boolean("sld_screened").notNull().default(false),
    asdScreened: boolean("asd_screened").notNull().default(false),
    adhdScreened: boolean("adhd_screened").notNull().default(false),
    giftedIdentified: boolean("gifted_identified").notNull().default(false),
    nccScoutParticipated: boolean("ncc_scout_participated")
      .notNull()
      .default(false),
    vocationalTradeSector: text("vocational_trade_sector"),
    vocationalJobRole: text("vocational_job_role"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolStudentUnique: uniqueIndex(
      "student_sdms_facilities_school_student_uidx",
    ).on(t.schoolId, t.studentId),
  }),
);

export const dpCoreTracker = pgTable(
  "dp_core_tracker",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "cascade" }),
    component: dpCoreComponentEnum("component").notNull(),
    progressJson: jsonb("progress_json")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    supervisorId: uuid("supervisor_id").references(() => users.id, {
      onDelete: "set null",
    }),
    status: text("status").notNull().default("IN_PROGRESS"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolStudentComponentUnique: uniqueIndex(
      "dp_core_tracker_school_student_component_uidx",
    ).on(t.schoolId, t.studentId, t.component),
  }),
);

export const studentSdmsFacilitiesRelations = relations(
  studentSdmsFacilities,
  ({ one }) => ({
    school: one(schools, {
      fields: [studentSdmsFacilities.schoolId],
      references: [schools.id],
    }),
    student: one(students, {
      fields: [studentSdmsFacilities.studentId],
      references: [students.id],
    }),
  }),
);

export const dpCoreTrackerRelations = relations(dpCoreTracker, ({ one }) => ({
  school: one(schools, {
    fields: [dpCoreTracker.schoolId],
    references: [schools.id],
  }),
  student: one(students, {
    fields: [dpCoreTracker.studentId],
    references: [students.id],
  }),
  supervisor: one(users, {
    fields: [dpCoreTracker.supervisorId],
    references: [users.id],
  }),
}));

