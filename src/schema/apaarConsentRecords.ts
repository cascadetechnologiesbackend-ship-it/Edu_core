// ─── APAAR Consent Records Ledger (MoE Annexure-1 / DPDP Sec 9) ───────────────
// Separated from students.ts to avoid circular runtime dependencies.

import {
  pgTable,
  uuid,
  text,
  boolean,
  date,
  timestamp,
  pgEnum,
  index,
} from "drizzle-orm/pg-core";
import { relations } from "drizzle-orm";
import { schools, academicYears, users } from "./core";
import { students } from "./students";

export const apaarConsentChoiceEnum = pgEnum("apaar_consent_choice", [
  "OPTION_A_CONSENT",
  "OPTION_B_REFUSED",
  "WITHDRAWN",
]);

export const guardianRelationshipEnum = pgEnum("guardian_relationship", [
  "FATHER",
  "MOTHER",
  "LEGAL_GUARDIAN",
  "SELF",
]);

export const guardianIdTypeEnum = pgEnum("guardian_id_type", [
  "AADHAAR_MASKED",
  "PAN",
  "VOTER_ID",
  "DRIVING_LICENCE",
  "PASSPORT",
  "OTHER",
]);

export type ApaarConsentChoice =
  (typeof apaarConsentChoiceEnum.enumValues)[number];
export type GuardianRelationship =
  (typeof guardianRelationshipEnum.enumValues)[number];
export type GuardianIdType = (typeof guardianIdTypeEnum.enumValues)[number];

export const apaarConsentRecords = pgTable(
  "apaar_consent_records",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    schoolId: uuid("school_id")
      .notNull()
      .references(() => schools.id, { onDelete: "restrict" }),
    studentId: uuid("student_id")
      .notNull()
      .references(() => students.id, { onDelete: "restrict" }),
    academicYearId: uuid("academic_year_id")
      .notNull()
      .references(() => academicYears.id, { onDelete: "restrict" }),
    consentChoice: apaarConsentChoiceEnum("consent_choice").notNull(),
    thirdPartyServicesOptIn: boolean("third_party_services_opt_in")
      .notNull()
      .default(false),
    isSelfConsent: boolean("is_self_consent").notNull().default(false),
    consentingGuardianName: text("consenting_guardian_name").notNull(),
    guardianRelationship: guardianRelationshipEnum("guardian_relationship").notNull(),
    guardianIdType: guardianIdTypeEnum("guardian_id_type").notNull(),
    guardianIdLast4: text("guardian_id_last4"),
    bilingualLanguageCode: text("bilingual_language_code")
      .notNull()
      .default("hi"),
    signedAt: date("signed_at").notNull(),
    signedPlace: text("signed_place"),
    signedDocumentS3Key: text("signed_document_s3_key"),
    recordedByUserId: uuid("recorded_by_user_id")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    principalVerifiedById: uuid("principal_verified_by_id").references(
      () => users.id,
      { onDelete: "set null" },
    ),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    withdrawalReason: text("withdrawal_reason"),
    dpoNotifiedAt: timestamp("dpo_notified_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    schoolStudentChoiceIdx: index(
      "apaar_consent_records_school_student_choice_idx",
    ).on(t.schoolId, t.studentId, t.consentChoice),
    latestLookupIdx: index("apaar_consent_records_latest_idx").on(
      t.schoolId,
      t.studentId,
      t.createdAt,
      t.id,
    ),
  }),
);

export const apaarConsentRecordsRelations = relations(
  apaarConsentRecords,
  ({ one }) => ({
    school: one(schools, {
      fields: [apaarConsentRecords.schoolId],
      references: [schools.id],
    }),
    student: one(students, {
      fields: [apaarConsentRecords.studentId],
      references: [students.id],
    }),
    academicYear: one(academicYears, {
      fields: [apaarConsentRecords.academicYearId],
      references: [academicYears.id],
    }),
    recordedByUser: one(users, {
      fields: [apaarConsentRecords.recordedByUserId],
      references: [users.id],
      relationName: "apaarConsentRecordedBy",
    }),
    principalVerifiedByUser: one(users, {
      fields: [apaarConsentRecords.principalVerifiedById],
      references: [users.id],
      relationName: "apaarConsentPrincipalVerifiedBy",
    }),
  }),
);
