// ─── Admissions Schema ────────────────────────────────────────────────────────
// Tables: admission_applications, admission_documents, admission_workflow_steps, waitlist

import {
  pgTable,
  uuid,
  text,
  boolean,
  timestamp,
  date,
  integer,
  numeric,
  jsonb,
  pgEnum,
  index,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { schools, academicYears, users } from "./core";
import { gradeLevelEnum, genderEnum, categoryEnum, bloodGroupEnum } from "./students";
import { classes, sections } from "./academics";
import { vouchers } from "./accounts";

// ─── Enums ────────────────────────────────────────────────────────────────────

export const entranceAssessmentStatusEnum = pgEnum(
  "entrance_assessment_status",
  ["DRAFT", "PUBLISHED", "EVALUATED", "MERIT_APPROVED"],
);

export const rteVerificationStatusEnum = pgEnum("rte_verification_status", [
  "PENDING",
  "VERIFIED",
  "REJECTED",
]);

export const registrationFeeStatusEnum = pgEnum("registration_fee_status", [
  "NOT_REQUIRED",
  "PENDING",
  "PAID",
  "WAIVED",
]);

export const admissionStatusEnum = pgEnum("admission_status", [
  "APPLIED",
  "SCREENING",
  "ENTRANCE_TEST",
  "INTERVIEW",
  "OFFER_LETTER",
  "ENROLLED",
  "REJECTED",
  "WAITLISTED",
  "WITHDRAWN",
]);

export const admissionDocTypeEnum = pgEnum("admission_doc_type", [
  "BIRTH_CERTIFICATE",
  "AADHAAR_PHOTO_MASKED",
  "PREVIOUS_TC",
  "VACCINATION_RECORD",
  "PASSPORT_PHOTO",
  "CASTE_CERTIFICATE",
  "INCOME_CERTIFICATE",
  "DISABILITY_CERTIFICATE",
  "APAAR_CONSENT_FORM",
  "PREVIOUS_REPORT_CARD",
  "OTHER",
]);

export const initialApaarConsentChoiceEnum = pgEnum(
  "initial_apaar_consent_choice",
  ["UNDECIDED", "OPTION_A_CONSENT", "OPTION_B_REFUSED"],
);

export type InitialApaarConsentChoice =
  (typeof initialApaarConsentChoiceEnum.enumValues)[number];

export const previousTcVerificationMethodEnum = pgEnum(
  "previous_tc_verification_method",
  [
    "UNVERIFIED",
    "SCHOOL_WEBSITE_PORTAL",
    "QR_VERIFIED",
    "BOARD_COUNTERSIGNED",
    "MANUAL_OVERRIDE",
  ],
);

export type PreviousTcVerificationMethod =
  (typeof previousTcVerificationMethodEnum.enumValues)[number];

export const sdmsDropboxStatusEnum = pgEnum("sdms_dropbox_status", [
  "NOT_REQUIRED",
  "PENDING_PREVIOUS_SCHOOL_RELEASE",
  "READY_TO_IMPORT",
  "IMPORTED",
  "BLOCK_MIS_ESCALATED",
]);

export type SdmsDropboxStatus =
  (typeof sdmsDropboxStatusEnum.enumValues)[number];

// ─── admission_applications ───────────────────────────────────────────────────

export const admissionApplications = pgTable(
  "admission_applications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationNumber: text("application_number").notNull(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYears.id, { onDelete: "restrict" }),
    // Applicant details — PII encrypted
    applicantNameEncrypted: text("applicant_name_encrypted").notNull(),
    dateOfBirth: timestamp("date_of_birth", { withTimezone: true }).notNull(),
    gender: genderEnum("gender").notNull(),
    bloodGroup: bloodGroupEnum("blood_group"),
    category: categoryEnum("category").notNull(),
    aadhaarNumberEncrypted: text("aadhaar_number_encrypted"),
    gradeAppliedFor: gradeLevelEnum("grade_applied_for").notNull(),
    preferredClassId: uuid("preferred_class_id").references(() => classes.id, {
      onDelete: "set null",
    }),
    preferredSectionId: uuid("preferred_section_id").references(
      () => sections.id,
      { onDelete: "set null" },
    ),
    entranceScore: numeric("entrance_score", { precision: 6, scale: 2 }),
    interviewScore: numeric("interview_score", { precision: 6, scale: 2 }),
    previousSchool: text("previous_school"),
    isTransferStudent: boolean("is_transfer_student").notNull().default(false),
    isMidYear: boolean("is_mid_year").notNull().default(false),
    joiningDate: date("joining_date"),
    lastClassCompleted: gradeLevelEnum("last_class_completed"),
    previousSchoolName: text("previous_school_name"),
    previousSchoolUdiseCode: text("previous_school_udise_code"),
    previousSchoolTcNumber: text("previous_school_tc_number"),
    previousSchoolBoard: text("previous_school_board"),
    previousTcPortalUrl: text("previous_tc_portal_url"),
    previousTcVerificationMethod: previousTcVerificationMethodEnum(
      "previous_tc_verification_method",
    )
      .notNull()
      .default("UNVERIFIED"),
    previousSchoolWorkingDays: integer("previous_school_working_days"),
    previousSchoolDaysPresent: integer("previous_school_days_present"),
    previousMarksPercentage: numeric("previous_marks_percentage", {
      precision: 5,
      scale: 2,
    }),
    pendingDuesAtPreviousSchool: numeric("pending_dues_at_previous_school", {
      precision: 12,
      scale: 2,
    }),
    tcVerifiedAt: timestamp("tc_verified_at", { withTimezone: true }),
    tcVerifiedById: uuid("tc_verified_by_id"),
    sdmsDropboxStatus: sdmsDropboxStatusEnum("sdms_dropbox_status")
      .notNull()
      .default("NOT_REQUIRED"),
    knownPenNumber: text("known_pen_number"),
    knownApaarId: text("known_apaar_id"),
    initialApaarConsentChoice: initialApaarConsentChoiceEnum(
      "initial_apaar_consent_choice",
    )
      .notNull()
      .default("UNDECIDED"),
    udiseSocialCategory: text("udise_social_category"),
    motherTongue: text("mother_tongue"),
    isCwsn: boolean("is_cwsn").notNull().default(false),
    cwsnImpairmentCode: text("cwsn_impairment_code"),
    // Parent / Guardian details — PII encrypted
    fatherNameEncrypted: text("father_name_encrypted").notNull(),
    motherNameEncrypted: text("mother_name_encrypted").notNull(),
    guardianNameEncrypted: text("guardian_name_encrypted"),
    primaryContactMobileEncrypted: text(
      "primary_contact_mobile_encrypted",
    ).notNull(),
    primaryContactEmailEncrypted: text(
      "primary_contact_email_encrypted",
    ).notNull(),
    addressEncrypted: text("address_encrypted").notNull(),
    pincode: text("pincode").notNull(),
    state: text("state"),
    district: text("district"),
    // Workflow
    status: admissionStatusEnum("status").notNull().default("APPLIED"),
    currentWorkflowStep: integer("current_workflow_step").notNull().default(1),
    assignedToUserId: uuid("assigned_to_user_id"),
    // Priorities
    isRteApplicant: boolean("is_rte_applicant").notNull().default(false),
    optInTransport: boolean("opt_in_transport").notNull().default(false),
    optInHostel: boolean("opt_in_hostel").notNull().default(false),
    hasSiblingInSchool: boolean("has_sibling_in_school")
      .notNull()
      .default(false),
    siblingStudentId: uuid("sibling_student_id"),
    isStaffWard: boolean("is_staff_ward").notNull().default(false),
    // Outcome
    rejectionReason: text("rejection_reason"),
    rejectedAt: timestamp("rejected_at", { withTimezone: true }),
    enrolledStudentId: uuid("enrolled_student_id"),
    enrolledAt: timestamp("enrolled_at", { withTimezone: true }),
    // DPDP: Consent given at step 1 (before any data entry)
    consentRecordedAt: timestamp("consent_recorded_at", { withTimezone: true }),
    consentPreferences: jsonb("consent_preferences").$type<Record<string, boolean>>(),
    // WP13: Guardian mobile hash, RTE verification, duplicate override, merit rank, registration billing, DPDP Sec 9(1) proof
    guardianMobileHash: text("guardian_mobile_hash"),
    rteCategory: text("rte_category"),
    rteDocumentVerified: boolean("rte_document_verified").notNull().default(false),
    rteVerificationStatus: rteVerificationStatusEnum("rte_verification_status")
      .notNull()
      .default("PENDING"),
    duplicateOverrideById: uuid("duplicate_override_by_id").references(
      () => users.id,
      { onDelete: "set null" },
    ),
    duplicateOverrideReason: text("duplicate_override_reason"),
    meritRank: integer("merit_rank"),
    registrationFeeAmount: numeric("registration_fee_amount", {
      precision: 12,
      scale: 2,
    }),
    registrationFeeStatus: registrationFeeStatusEnum("registration_fee_status")
      .notNull()
      .default("NOT_REQUIRED"),
    registrationFeeVoucherId: uuid("registration_fee_voucher_id").references(
      () => vouchers.id,
      { onDelete: "set null" },
    ),
    registrationFeePaidAt: timestamp("registration_fee_paid_at", {
      withTimezone: true,
    }),
    dpdpConsentTimestamp: timestamp("dpdp_consent_timestamp", {
      withTimezone: true,
    }),
    dpdpConsentVersion: text("dpdp_consent_version"),
    dpdpConsentMeta: jsonb("dpdp_consent_meta").$type<Record<string, unknown>>(),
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
    appNumberUnique: unique("admission_applications_number_unique").on(
      t.schoolId,
      t.applicationNumber,
    ),
    schoolYearIdx: index("admission_applications_school_year_idx").on(
      t.schoolId,
      t.academicYearId,
    ),
    statusIdx: index("admission_applications_status_idx").on(t.status),
    gradeIdx: index("admission_applications_grade_idx").on(t.gradeAppliedFor),
    midYearIdx: index("admission_applications_mid_year_idx").on(
      t.schoolId,
      t.isMidYear,
      t.sdmsDropboxStatus,
    ),
  }),
);

// ─── admission_documents ─────────────────────────────────────────────────────

export const admissionDocuments = pgTable(
  "admission_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => admissionApplications.id, { onDelete: "restrict" }),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    documentType: admissionDocTypeEnum("document_type").notNull(),
    s3Key: text("s3_key").notNull(),
    originalFileName: text("original_filename").notNull(),
    mimeType: text("mime_type").notNull(),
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
    applicationIdx: index("admission_documents_application_idx").on(
      t.applicationId,
    ),
    schoolIdx: index("admission_documents_school_idx").on(t.schoolId),
  }),
);

// ─── admission_workflow_steps ─────────────────────────────────────────────────

export const admissionWorkflowSteps = pgTable(
  "admission_workflow_steps",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => admissionApplications.id, { onDelete: "restrict" }),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    stepNumber: integer("step_number").notNull(),
    stepName: text("step_name").notNull(),
    status: text("status").notNull().default("PENDING"), // PENDING, COMPLETED, SKIPPED
    completedById: uuid("completed_by_id"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    applicationStepUnique: unique("admission_workflow_unique").on(
      t.applicationId,
      t.stepNumber,
    ),
    applicationIdx: index("admission_workflow_steps_application_idx").on(
      t.applicationId,
    ),
  }),
);

// ─── waitlist ─────────────────────────────────────────────────────────────────

export const waitlist = pgTable(
  "waitlist",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => admissionApplications.id, { onDelete: "restrict" }),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYears.id, { onDelete: "restrict" }),
    gradeAppliedFor: gradeLevelEnum("grade_applied_for").notNull(),
    rank: integer("rank").notNull(),
    category: categoryEnum("category").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    offeredAt: timestamp("offered_at", { withTimezone: true }),
    offerExpiresAt: timestamp("offer_expires_at", { withTimezone: true }),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    gradeRankIdx: index("waitlist_grade_rank_idx").on(
      t.schoolId,
      t.academicYearId,
      t.gradeAppliedFor,
      t.rank,
    ),
    activeOfferIdx: index("waitlist_school_year_grade_active_offer_idx").on(
      t.schoolId,
      t.academicYearId,
      t.gradeAppliedFor,
      t.isActive,
      t.offeredAt,
      t.offerExpiresAt,
    ),
  }),
);

// ─── Relations ────────────────────────────────────────────────────────────────

export const admissionApplicationsRelations = relations(
  admissionApplications,
  ({ one, many }) => ({
    school: one(schools, {
      fields: [admissionApplications.schoolId],
      references: [schools.id],
    }),
    academicYear: one(academicYears, {
      fields: [admissionApplications.academicYearId],
      references: [academicYears.id],
    }),
    preferredClass: one(classes, {
      fields: [admissionApplications.preferredClassId],
      references: [classes.id],
    }),
    preferredSection: one(sections, {
      fields: [admissionApplications.preferredSectionId],
      references: [sections.id],
    }),
    documents: many(admissionDocuments),
    workflowSteps: many(admissionWorkflowSteps),
  }),
);

export const admissionDocumentsRelations = relations(
  admissionDocuments,
  ({ one }) => ({
    application: one(admissionApplications, {
      fields: [admissionDocuments.applicationId],
      references: [admissionApplications.id],
    }),
    school: one(schools, {
      fields: [admissionDocuments.schoolId],
      references: [schools.id],
    }),
  }),
);

export const admissionWorkflowStepsRelations = relations(
  admissionWorkflowSteps,
  ({ one }) => ({
    application: one(admissionApplications, {
      fields: [admissionWorkflowSteps.applicationId],
      references: [admissionApplications.id],
    }),
    school: one(schools, {
      fields: [admissionWorkflowSteps.schoolId],
      references: [schools.id],
    }),
  }),
);

export const waitlistRelations = relations(waitlist, ({ one }) => ({
  application: one(admissionApplications, {
    fields: [waitlist.applicationId],
    references: [admissionApplications.id],
  }),
  school: one(schools, {
    fields: [waitlist.schoolId],
    references: [schools.id],
  }),
  academicYear: one(academicYears, {
    fields: [waitlist.academicYearId],
    references: [academicYears.id],
  }),
}));

// ─── WP13: entrance_assessments, entrance_scores, public_intake_rate_limits ───

export const entranceAssessments = pgTable(
  "entrance_assessments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYears.id, { onDelete: "restrict" }),
    gradeLevel: gradeLevelEnum("grade_level").notNull(),
    title: text("title").notNull(),
    assessmentDate: date("assessment_date").notNull(),
    maxScore: numeric("max_score", { precision: 6, scale: 2 })
      .notNull()
      .default("100.00"),
    passingScore: numeric("passing_score", { precision: 6, scale: 2 })
      .notNull()
      .default("35.00"),
    entranceWeightPct: integer("entrance_weight_pct").notNull().default(70),
    interviewWeightPct: integer("interview_weight_pct").notNull().default(30),
    meritApprovedById: uuid("merit_approved_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    meritApprovedAt: timestamp("merit_approved_at", { withTimezone: true }),
    status: entranceAssessmentStatusEnum("status").notNull().default("DRAFT"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolYearGradeIdx: index(
      "entrance_assessments_school_year_grade_idx",
    ).on(t.schoolId, t.academicYearId, t.gradeLevel),
  }),
);

export const entranceScores = pgTable(
  "entrance_scores",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    assessmentId: uuid("assessment_id")
      .notNull()
      .references(() => entranceAssessments.id, { onDelete: "cascade" }),
    applicationId: uuid("application_id")
      .notNull()
      .references(() => admissionApplications.id, { onDelete: "cascade" }),
    rawScore: numeric("raw_score", { precision: 6, scale: 2 })
      .notNull()
      .default("0.00"),
    interviewScore: numeric("interview_score", { precision: 6, scale: 2 })
      .notNull()
      .default("0.00"),
    totalScore: numeric("total_score", { precision: 6, scale: 2 })
      .notNull()
      .default("0.00"),
    remarks: text("remarks"),
    evaluatedById: uuid("evaluated_by_id").references(() => users.id, {
      onDelete: "set null",
    }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    assessmentApplicationUnique: uniqueIndex(
      "entrance_scores_assessment_application_uidx",
    ).on(t.assessmentId, t.applicationId),
  }),
);

export const publicIntakeRateLimits = pgTable(
  "public_intake_rate_limits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    clientIp: text("client_ip").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolIpIdx: index("public_intake_rate_limits_school_ip_idx").on(
      t.schoolId,
      t.clientIp,
      t.createdAt,
    ),
  }),
);

export const entranceAssessmentsRelations = relations(
  entranceAssessments,
  ({ one, many }) => ({
    school: one(schools, {
      fields: [entranceAssessments.schoolId],
      references: [schools.id],
    }),
    academicYear: one(academicYears, {
      fields: [entranceAssessments.academicYearId],
      references: [academicYears.id],
    }),
    scores: many(entranceScores),
  }),
);

export const entranceScoresRelations = relations(entranceScores, ({ one }) => ({
  school: one(schools, {
    fields: [entranceScores.schoolId],
    references: [schools.id],
  }),
  assessment: one(entranceAssessments, {
    fields: [entranceScores.assessmentId],
    references: [entranceAssessments.id],
  }),
  application: one(admissionApplications, {
    fields: [entranceScores.applicationId],
    references: [admissionApplications.id],
  }),
}));
