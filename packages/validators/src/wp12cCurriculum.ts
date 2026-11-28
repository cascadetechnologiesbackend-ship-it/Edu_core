import { z } from "zod";

export const LANGUAGE_ROLES = [
  "FIRST",
  "SECOND",
  "THIRD",
  "ELECTIVE",
  "NONE",
] as const;

export type LanguageRole = (typeof LANGUAGE_ROLES)[number];

export const IB_PLANNER_STATUSES = [
  "DRAFT",
  "COLLABORATED",
  "REFLECTED",
] as const;

export const DP_CORE_COMPONENTS = ["TOK", "EE", "CAS"] as const;
export const MYP_CRITERIA = ["A", "B", "C", "D"] as const;

export const upsertCurriculumMappingSchema = z.object({
  id: z.string().uuid().optional(),
  board: z.enum(["CBSE", "ICSE", "STATE_BOARD", "IGCSE", "IB"]),
  gradeLevel: z.number().int().min(0).max(12),
  subjectId: z.string().uuid(),
  externalCode: z.string().trim().min(1).max(64),
  title: z.string().trim().min(2).max(200),
  textbook: z.string().trim().max(200).nullable().optional(),
  edition: z.string().trim().max(80).nullable().optional(),
  learningOutcomes: z.array(z.string().trim().min(1)).default([]),
  competencyTags: z.array(z.string().trim().min(1)).default([]),
});

export const saveClassSubjectLanguageSchema = z.object({
  classSubjectId: z.string().uuid(),
  languageRole: z.enum(LANGUAGE_ROLES),
  medium: z.string().trim().max(60).nullable().optional(),
  electiveBlockGroup: z.string().trim().max(60).nullable().optional(),
});

export const upsertStreamSchema = z.object({
  id: z.string().uuid().optional(),
  code: z.string().trim().min(1).max(32),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).nullable().optional(),
  eligibilityRulesJson: z.record(z.unknown()).default({}),
  subjects: z
    .array(
      z.object({
        subjectId: z.string().uuid(),
        isCore: z.boolean().default(true),
      }),
    )
    .default([]),
});

export const upsertStudentSdmsFacilitySchema = z.object({
  studentId: z.string().uuid(),
  cwsnImpairmentCode: z.string().trim().max(32).nullable().optional(),
  disabilityPercentage: z.number().int().min(0).max(100).nullable().optional(),
  sldScreened: z.boolean().default(false),
  asdScreened: z.boolean().default(false),
  adhdScreened: z.boolean().default(false),
  giftedIdentified: z.boolean().default(false),
  nccScoutParticipated: z.boolean().default(false),
  vocationalTradeSector: z.string().trim().max(120).nullable().optional(),
  vocationalJobRole: z.string().trim().max(120).nullable().optional(),
});

export const upsertIbUnitPlannerSchema = z.object({
  id: z.string().uuid().optional(),
  classId: z.string().uuid(),
  subjectId: z.string().uuid(),
  statementOfInquiry: z.string().trim().min(3).max(1000),
  keyConcepts: z.array(z.string().trim().min(1)).default([]),
  relatedConcepts: z.string().trim().max(400).nullable().optional(),
  globalContext: z.string().trim().max(200).nullable().optional(),
  atlSkills: z.array(z.string().trim().min(1)).default([]),
  learningOutcomes: z.string().trim().max(2000).nullable().optional(),
  resources: z.string().trim().max(2000).nullable().optional(),
  status: z.enum(IB_PLANNER_STATUSES).default("DRAFT"),
});

export const upsertDpCoreTrackerSchema = z.object({
  studentId: z.string().uuid(),
  component: z.enum(DP_CORE_COMPONENTS),
  progressJson: z.record(z.unknown()).default({}),
  supervisorId: z.string().uuid().nullable().optional(),
  status: z.string().trim().min(2).max(40).default("IN_PROGRESS"),
});

export const upsertMypCriterionScoreSchema = z.object({
  markEntryId: z.string().uuid(),
  criterion: z.enum(MYP_CRITERIA),
  level: z.number().int().min(0).max(8),
});
