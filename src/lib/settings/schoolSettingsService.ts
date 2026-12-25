import * as dbModule from "@schoolmitra/database";

const getDb = () => dbModule.db;
const withTenant = <T>(
  schoolId: string,
  fn: (tx: typeof dbModule.db) => Promise<T>,
): Promise<T> => {
  try {
    const wt = (dbModule as any).withTenant;
    if (typeof wt === "function") {
      return wt(schoolId, fn);
    }
  } catch {
    // Fallback for partial unit-test `@/db` mocks that omit `withTenant`
  }
  return fn(dbModule.db);
};
import {
  schools,
  academicCalendarEvents,
  academicYears,
  classes,
  sections,
  subjects,
  feeHeads,
  feeStructures,
  salaryTemplates,
  schoolProvisions,
  bellSchedule,
  timetablePeriods,
  sectionSubjectTeachers,
  students,
  boardProfiles,
  classBoards,
  examTypes,
  gradeRules,
  reportCardTemplates,
  auditLogs,
} from "@schoolmitra/database/schema";
import { eq, and, asc, desc, inArray, isNull, sql } from "drizzle-orm";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { invalidateSchoolCache } from "@/lib/schoolCache";
import { z } from "zod";
import {
  createSchoolSchema,
  createAcademicYearSchema,
  schoolProfileUpdateSchema,
  boardProfileInputSchema,
  classBoardInputSchema,
  boardSwitchInputSchema,
  upsertReportCardTemplateSchema,
  type SchoolProfileUpdateInput,
  type BoardProfileInput,
} from "@schoolmitra/validators";
import {
  calculateSchoolProfileCompleteness,
  type CompletenessResult,
} from "@/lib/profileCompleteness";
import { uploadBufferToS3, getPresignedDownloadUrl } from "@/lib/storage";
import {
  upsertBoardProfile,
  upsertClassBoard,
  previewBoardSwitch,
  executeBoardSwitch,
} from "@/lib/boardProfileService";
import { validateBoardOnboardingInput } from "@/lib/statePackCatalog";
import { BLUEPRINT_VERSION } from "@/lib/examBoardBlueprints";
import {
  approveFullDataExportJob,
  cancelDataExportJob,
  estimateSchoolDataExport,
  getExportDownloadUrl,
  listDataExportJobsWithProgress,
  prepareRetryDataExportJob,
  requestDataExportJob,
} from "@/lib/dataExportService";
import { launchDataExportJobInBackground } from "@/workers/dataExportWorker";
import type { DataExportMode } from "@/lib/schoolArchiveExporter";
import { getCBSEDefaultRules } from "@/lib/gradeEngine";

// ─── School Profile & Setup Hub ──────────────────────────────────────────────

const wizardSchema = createSchoolSchema.and(
  z.object({
    academicYearLabel: createAcademicYearSchema.shape.label,
    academicYearStart: createAcademicYearSchema.shape.startDate,
    academicYearEnd: createAcademicYearSchema.shape.endDate,
  }),
);

export async function getSchoolProfile() {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const school = await requireSchool(ctx);

  const schoolRecord = await withTenant(school.id, async (tx) =>
    tx.query.schools.findFirst({
      where: eq(schools.id, school.id),
    }),
  );

  if (!schoolRecord) {
    throw new Error("School not found");
  }

  let logoUrl: string | null = null;
  if (schoolRecord.logoS3Key) {
    try {
      logoUrl = await getPresignedDownloadUrl(schoolRecord.logoS3Key, 900);
    } catch (e) {
      console.error("Failed to generate presigned url for school logo:", e);
    }
  }

  const completeness: CompletenessResult = calculateSchoolProfileCompleteness({
    name: schoolRecord.name,
    address: schoolRecord.address,
    city: schoolRecord.city,
    state: schoolRecord.state,
    pincode: schoolRecord.pincode,
    phone: schoolRecord.phone,
    email: schoolRecord.email,
    principalName: schoolRecord.principalName,
    establishedYear: schoolRecord.establishedYear,
    board: schoolRecord.board,
    udiseCode: schoolRecord.udiseCode,
    logoS3Key: schoolRecord.logoS3Key,
    themeColors: schoolRecord.themeColors,
    website: schoolRecord.website,
    motto: schoolRecord.motto,
    about: schoolRecord.about,
    socialHandles: schoolRecord.socialHandles,
  });

  return {
    school: {
      ...schoolRecord,
      logoUrl,
    },
    completeness,
  };
}

export async function updateSchoolProfile(data: SchoolProfileUpdateInput) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const school = await requireSchool(ctx);

  let validated;
  try {
    validated = schoolProfileUpdateSchema.parse(data);
  } catch (err: any) {
    if (err instanceof z.ZodError) {
      throw new Error(
        err.issues[0]?.message || "Validation failed on school profile fields.",
      );
    }
    throw err;
  }

  const updatePayload: Record<string, any> = {
    updatedAt: new Date(),
  };

  if (validated.name !== undefined) updatePayload.name = validated.name;
  if (validated.board !== undefined) updatePayload.board = validated.board;
  if (validated.udiseCode !== undefined) updatePayload.udiseCode = validated.udiseCode;
  if (validated.address !== undefined) updatePayload.address = validated.address;
  if (validated.city !== undefined) updatePayload.city = validated.city;
  if (validated.state !== undefined) updatePayload.state = validated.state;
  if (validated.pincode !== undefined) updatePayload.pincode = validated.pincode;
  if (validated.phone !== undefined) updatePayload.phone = validated.phone;
  if (validated.email !== undefined) updatePayload.email = validated.email;
  if (validated.principalName !== undefined)
    updatePayload.principalName = validated.principalName;
  if (validated.establishedYear !== undefined)
    updatePayload.establishedYear = validated.establishedYear;
  if (validated.website !== undefined) updatePayload.website = validated.website;
  if (validated.motto !== undefined) updatePayload.motto = validated.motto;
  if (validated.about !== undefined) updatePayload.about = validated.about;
  if (validated.socialHandles !== undefined)
    updatePayload.socialHandles = validated.socialHandles;
  if (validated.themeColors !== undefined)
    updatePayload.themeColors = validated.themeColors;

  await withTenant(school.id, async (tx) => {
    await tx.update(schools).set(updatePayload).where(eq(schools.id, school.id));
  });

  await invalidateSchoolCache(school.id);

  return await getSchoolProfile();
}

export async function uploadSchoolLogoBuffer(params: {
  buffer: Buffer;
  mimeType: string;
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const school = await requireSchool(ctx);

  const allowedTypes = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/svg+xml",
  ];
  if (!allowedTypes.includes(params.mimeType)) {
    throw new Error(
      "Invalid image format. Allowed formats: PNG, JPEG, WebP, SVG.",
    );
  }

  if (params.buffer.byteLength === 0) {
    throw new Error("No file provided");
  }

  if (params.buffer.byteLength > 2 * 1024 * 1024) {
    throw new Error("Logo image must be smaller than 2MB.");
  }

  const ext =
    params.mimeType === "image/png"
      ? "png"
      : params.mimeType === "image/webp"
        ? "webp"
        : params.mimeType === "image/svg+xml"
          ? "svg"
          : "jpg";
  const s3Key = `${school.id}/branding/logo.${ext}`;

  const uploadResult = await uploadBufferToS3(
    s3Key,
    params.buffer,
    params.mimeType,
  );
  if (!uploadResult.success) {
    throw new Error(uploadResult.error || "Failed to upload logo to storage.");
  }

  await withTenant(school.id, async (tx) => {
    await tx
      .update(schools)
      .set({
        logoS3Key: s3Key,
        updatedAt: new Date(),
      })
      .where(eq(schools.id, school.id));
  });

  return await getSchoolProfile();
}

export async function setupSchool(data: z.infer<typeof wizardSchema>) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN"]);
  const school = await requireSchool(ctx);

  const validatedData = wizardSchema.parse(data);
  const startDt = new Date(validatedData.academicYearStart);
  const endDt = new Date(validatedData.academicYearEnd);
  if (Number.isNaN(startDt.getTime()) || Number.isNaN(endDt.getTime()) || startDt >= endDt) {
    throw new Error("Academic year start date must be earlier than the end date.");
  }

  await withTenant(school.id, async (tx) => {
    const db = getDb();
    const client = typeof (tx as any)?.update === "function" ? tx : db;
    await client
      .update(schools)
      .set({
        name: validatedData.name,
        address: validatedData.address,
        city: validatedData.city,
        state: validatedData.state,
        pincode: validatedData.pincode,
        phone: validatedData.phone,
        email: validatedData.email,
        principalName: validatedData.principalName,
        establishedYear: validatedData.establishedYear,
        board: validatedData.board,
        udiseCode: validatedData.udiseCode ?? null,
        updatedAt: new Date(),
      })
      .where(eq(schools.id, school.id));

    await client
      .update(academicYears)
      .set({
        isActive: false,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(academicYears.schoolId, school.id),
          eq(academicYears.isActive, true),
        ),
      );

    const queryClient =
      typeof (tx as any)?.query?.academicYears?.findFirst === "function"
        ? tx
        : db;
    const existingYear = await queryClient.query.academicYears.findFirst({
      where: and(
        eq(academicYears.schoolId, school.id),
        eq(academicYears.label, validatedData.academicYearLabel),
      ),
    });

    if (existingYear) {
      await client
        .update(academicYears)
        .set({
          startDate: new Date(validatedData.academicYearStart),
          endDate: new Date(validatedData.academicYearEnd),
          isActive: true,
          deletedAt: null,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(academicYears.id, existingYear.id),
            eq(academicYears.schoolId, school.id),
          ),
        );
    } else {
      const inserter = typeof (tx as any)?.insert === "function" ? tx : db;
      await inserter.insert(academicYears).values({
        schoolId: school.id,
        label: validatedData.academicYearLabel,
        startDate: new Date(validatedData.academicYearStart),
        endDate: new Date(validatedData.academicYearEnd),
        isActive: true,
      });
    }
  });

  await invalidateSchoolCache(school.id);

  return { success: true };
}

export interface Milestone {
  key: string;
  name: string;
  isComplete: boolean;
  metric: string;
}

export interface OperationalMilestone {
  key:
    | "bellSchedulePeriods"
    | "sectionsWithTimetable"
    | "feePricing"
    | "teacherAllocations"
    | "studentEnrollment";
  name: string;
  isComplete: boolean;
  status: "COMPLETE" | "PARTIAL" | "NOT_STARTED";
  metric: string;
  details?: Record<string, any>;
}

export interface ConfigurationHealthStats {
  isProvisioned: boolean;
  provisionedAt?: string | undefined;
  blueprintVersion?: string | undefined;
  configurationScore: number;
  operationalScore: number;
  overallScore: number;
  isOperationallyReady: boolean;
  configurationMilestones: Milestone[];
  operationalMilestones: OperationalMilestone[];
  classesCount: number;
  sectionsCount: number;
  subjectsCount: number;
  feeHeadsCount: number;
  salaryTemplatesCount: number;
  holidaysCount: number;
  hasActiveAcademicYear: boolean;
  bellScheduleCount: number;
  totalActiveSections: number;
  sectionsWithTimetableCount: number;
  pricedFeeHeadsCount: number;
  unpricedFeeHeadsCount: number;
  activeTeacherAllocationsCount: number;
  enrolledStudentsCount: number;
  categories: {
    key: string;
    title: string;
    description: string;
    href: string;
    secondaryHref?: string;
    secondaryLabel?: string;
    status: "COMPLETE" | "PARTIAL" | "NOT_STARTED";
    metric: string;
    nextBestAction?: {
      label: string;
      href: string;
    };
  }[];
}

export async function getSchoolConfigurationHealthAction(): Promise<ConfigurationHealthStats> {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const school = await requireSchool(ctx);

  const [
    [activeYearRes],
    [classesRes],
    [sectionsRes],
    [subjectsRes],
    [feeHeadsRes],
    [salaryRes],
    [holidaysRes],
    provision,
    [bellRes],
    [timetableSectionsRes],
    [pricedFeeHeadsRes],
    [teacherAllocationsRes],
    [studentsRes],
  ] = await withTenant(school.id, async (tx) => {
    const db = getDb();
    const client = typeof (tx as any)?.select === "function" ? tx : db;
    const queryClient =
      typeof (tx as any)?.query?.schoolProvisions?.findFirst === "function"
        ? tx
        : db;

    const r1 = await client
      .select({ count: sql<number>`count(*)::int` })
      .from(academicYears)
      .where(
        and(
          eq(academicYears.schoolId, school.id),
          eq(academicYears.isActive, true),
        ),
      );
    const r2 = await client
      .select({ count: sql<number>`count(*)::int` })
      .from(classes)
      .where(and(eq(classes.schoolId, school.id), eq(classes.isActive, true)));
    const r3 = await client
      .select({ count: sql<number>`count(*)::int` })
      .from(sections)
      .where(
        and(
          eq(sections.schoolId, school.id),
          eq(sections.isActive, true),
          sql`${sections.deletedAt} IS NULL`,
        ),
      );
    const r4 = await client
      .select({ count: sql<number>`count(*)::int` })
      .from(subjects)
      .where(eq(subjects.schoolId, school.id));
    const r5 = await client
      .select({ count: sql<number>`count(*)::int` })
      .from(feeHeads)
      .where(
        and(
          eq(feeHeads.schoolId, school.id),
          eq(feeHeads.isActive, true),
          sql`${feeHeads.deletedAt} IS NULL`,
        ),
      );
    const r6 = await client
      .select({ count: sql<number>`count(*)::int` })
      .from(salaryTemplates)
      .where(eq(salaryTemplates.schoolId, school.id));
    const r7 = await client
      .select({ count: sql<number>`count(*)::int` })
      .from(academicCalendarEvents)
      .where(
        and(
          eq(academicCalendarEvents.schoolId, school.id),
          eq(academicCalendarEvents.isActive, true),
          isNull(academicCalendarEvents.deletedAt),
          inArray(academicCalendarEvents.eventType, ["HOLIDAY", "VACATION"]),
        ),
      );
    const r8 = await queryClient.query.schoolProvisions.findFirst({
      where: eq(schoolProvisions.schoolId, school.id),
    });
    const r9 = await client
      .select({ count: sql<number>`count(*)::int` })
      .from(bellSchedule)
      .where(
        and(eq(bellSchedule.schoolId, school.id), eq(bellSchedule.isActive, true)),
      );
    const r10 = await client
      .select({
        count: sql<number>`count(distinct ${timetablePeriods.sectionId})::int`,
      })
      .from(timetablePeriods)
      .innerJoin(sections, eq(timetablePeriods.sectionId, sections.id))
      .where(
        and(
          eq(timetablePeriods.schoolId, school.id),
          eq(timetablePeriods.isActive, true),
          eq(sections.isActive, true),
          sql`${sections.deletedAt} IS NULL`,
        ),
      );
    const r11 = await client
      .select({
        count: sql<number>`count(distinct ${feeStructures.feeHeadId})::int`,
      })
      .from(feeStructures)
      .innerJoin(feeHeads, eq(feeStructures.feeHeadId, feeHeads.id))
      .where(
        and(
          eq(feeStructures.schoolId, school.id),
          eq(feeStructures.isActive, true),
          sql`${feeStructures.deletedAt} IS NULL`,
          sql`CAST(${feeStructures.amount} AS NUMERIC) > 0`,
          eq(feeHeads.isActive, true),
          sql`${feeHeads.deletedAt} IS NULL`,
        ),
      );
    const r12 = await client
      .select({ count: sql<number>`count(*)::int` })
      .from(sectionSubjectTeachers)
      .where(
        and(
          eq(sectionSubjectTeachers.schoolId, school.id),
          eq(sectionSubjectTeachers.isActive, true),
        ),
      );
    const r13 = await client
      .select({ count: sql<number>`count(*)::int` })
      .from(students)
      .where(
        and(
          eq(students.schoolId, school.id),
          eq(students.isActive, true),
          sql`${students.deletedAt} IS NULL`,
        ),
      );

    return [r1, r2, r3, r4, r5, r6, r7, r8, r9, r10, r11, r12, r13] as const;
  });

  const hasActiveYear = (activeYearRes?.count ?? 0) > 0;
  const classesCount = classesRes?.count ?? 0;
  const sectionsCount = sectionsRes?.count ?? 0;
  const subjectsCount = subjectsRes?.count ?? 0;
  const totalActiveFeeHeads = feeHeadsRes?.count ?? 0;
  const salaryTemplatesCount = salaryRes?.count ?? 0;
  const holidaysCount = holidaysRes?.count ?? 0;

  const bellScheduleCount = bellRes?.count ?? 0;
  const totalActiveSections = sectionsCount;
  const sectionsWithTimetableCount = timetableSectionsRes?.count ?? 0;
  const pricedFeeHeadsCount = pricedFeeHeadsRes?.count ?? 0;
  const unpricedFeeHeadsCount = Math.max(
    0,
    totalActiveFeeHeads - pricedFeeHeadsCount,
  );
  const activeTeacherAllocationsCount = teacherAllocationsRes?.count ?? 0;
  const enrolledStudentsCount = studentsRes?.count ?? 0;

  let completedConfigMilestones = 0;
  if (hasActiveYear) completedConfigMilestones++;
  if (classesCount > 0) completedConfigMilestones++;
  if (subjectsCount > 0) completedConfigMilestones++;
  if (totalActiveFeeHeads > 0) completedConfigMilestones++;
  if (salaryTemplatesCount > 0) completedConfigMilestones++;
  if (holidaysCount > 0) completedConfigMilestones++;

  const configurationScore = Math.round((completedConfigMilestones / 6) * 100);

  const configurationMilestones: Milestone[] = [
    {
      key: "academicCalendar",
      name: "Academic Calendar & Active Year",
      isComplete: hasActiveYear,
      metric: hasActiveYear ? "Active Session Set" : "Session Missing",
    },
    {
      key: "classesSections",
      name: "Classes & Sections Hierarchy",
      isComplete: classesCount > 0,
      metric: `${classesCount} Classes • ${totalActiveSections} Sections`,
    },
    {
      key: "curriculumSubjects",
      name: "Curriculum & Subjects",
      isComplete: subjectsCount > 0,
      metric: `${subjectsCount} Subjects Configured`,
    },
    {
      key: "feeHeads",
      name: "Fee Heads Definition",
      isComplete: totalActiveFeeHeads > 0,
      metric: `${totalActiveFeeHeads} Fee Heads Defined`,
    },
    {
      key: "salaryTemplates",
      name: "HR Salary Templates",
      isComplete: salaryTemplatesCount > 0,
      metric: `${salaryTemplatesCount} Templates Defined`,
    },
    {
      key: "holidays",
      name: "Holidays & Closures",
      isComplete: holidaysCount > 0,
      metric: `${holidaysCount} Holidays Scheduled`,
    },
  ];

  const isBellScheduleComplete = bellScheduleCount > 0;
  const isSectionsWithTimetableComplete =
    totalActiveSections > 0 && sectionsWithTimetableCount === totalActiveSections;
  const isFeePricingComplete =
    totalActiveFeeHeads > 0 && pricedFeeHeadsCount === totalActiveFeeHeads;
  const isTeacherAllocationsComplete = activeTeacherAllocationsCount > 0;
  const isStudentEnrollmentComplete = enrolledStudentsCount > 0;

  let completedOperationalMilestones = 0;
  if (isBellScheduleComplete) completedOperationalMilestones++;
  if (isSectionsWithTimetableComplete) completedOperationalMilestones++;
  if (isFeePricingComplete) completedOperationalMilestones++;
  if (isTeacherAllocationsComplete) completedOperationalMilestones++;
  if (isStudentEnrollmentComplete) completedOperationalMilestones++;

  const operationalScore = Math.round((completedOperationalMilestones / 5) * 100);
  const isOperationallyReady = completedOperationalMilestones === 5;

  const operationalMilestones: OperationalMilestone[] = [
    {
      key: "bellSchedulePeriods",
      name: "Bell Schedule Periods",
      isComplete: isBellScheduleComplete,
      status: isBellScheduleComplete ? "COMPLETE" : "NOT_STARTED",
      metric: isBellScheduleComplete
        ? `${bellScheduleCount} Periods Active`
        : "0 Periods Active",
      details: { count: bellScheduleCount },
    },
    {
      key: "sectionsWithTimetable",
      name: "Timetable Published Coverage",
      isComplete: isSectionsWithTimetableComplete,
      status: isSectionsWithTimetableComplete
        ? "COMPLETE"
        : sectionsWithTimetableCount > 0
          ? "PARTIAL"
          : "NOT_STARTED",
      metric: `${sectionsWithTimetableCount}/${totalActiveSections} Sections Scheduled`,
      details: {
        sectionsWithTimetable: sectionsWithTimetableCount,
        totalActiveSections,
      },
    },
    {
      key: "feePricing",
      name: "Fee Structure Pricing",
      isComplete: isFeePricingComplete,
      status: isFeePricingComplete
        ? "COMPLETE"
        : totalActiveFeeHeads > 0
          ? "PARTIAL"
          : "NOT_STARTED",
      metric: `${pricedFeeHeadsCount}/${totalActiveFeeHeads} Heads Priced`,
      details: {
        pricedFeeHeads: pricedFeeHeadsCount,
        unpricedFeeHeads: unpricedFeeHeadsCount,
        totalActiveFeeHeads,
      },
    },
    {
      key: "teacherAllocations",
      name: "Teacher Section Allocations",
      isComplete: isTeacherAllocationsComplete,
      status: isTeacherAllocationsComplete ? "COMPLETE" : "NOT_STARTED",
      metric: isTeacherAllocationsComplete
        ? `${activeTeacherAllocationsCount} Active Allocations`
        : "0 Allocations",
      details: { count: activeTeacherAllocationsCount },
    },
    {
      key: "studentEnrollment",
      name: "Student Enrollment",
      isComplete: isStudentEnrollmentComplete,
      status: isStudentEnrollmentComplete ? "COMPLETE" : "NOT_STARTED",
      metric: isStudentEnrollmentComplete
        ? `${enrolledStudentsCount} Enrolled Students`
        : "0 Enrolled Students",
      details: { count: enrolledStudentsCount },
    },
  ];

  const categories = [
    {
      key: "academic-calendar",
      title: "Academic Calendar & Terms",
      description:
        "Active academic session, term boundaries, and calendar schedule.",
      href: "/academics/setup/calendar",
      status: hasActiveYear ? ("COMPLETE" as const) : ("NOT_STARTED" as const),
      metric: hasActiveYear ? "Active Session Set" : "Session Missing",
    },
    {
      key: "classes-sections",
      title: "Classes & Sections",
      description: "Grade hierarchy, class names, and active sections.",
      href: "/academics",
      status:
        classesCount > 0
          ? totalActiveSections > 0
            ? ("COMPLETE" as const)
            : ("PARTIAL" as const)
          : ("NOT_STARTED" as const),
      metric: `${classesCount} Classes • ${totalActiveSections} Sections`,
    },
    {
      key: "curriculum-subjects",
      title: "Curriculum & Subjects",
      description:
        "Class-wise theory, practical, language, and co-scholastic subjects.",
      href: "/academics/subjects",
      status:
        subjectsCount > 0 ? ("COMPLETE" as const) : ("NOT_STARTED" as const),
      metric: `${subjectsCount} Subjects Configured`,
    },
    {
      key: "fee-structures",
      title: "Fee Structures & Heads",
      description:
        "Tuition, transport, lab fees and chart-of-accounts mapping.",
      href: "/school/fee-structures",
      status: isFeePricingComplete
        ? ("COMPLETE" as const)
        : totalActiveFeeHeads > 0
          ? ("PARTIAL" as const)
          : ("NOT_STARTED" as const),
      metric: `${pricedFeeHeadsCount}/${totalActiveFeeHeads} Heads Priced (${unpricedFeeHeadsCount} Unpriced)`,
      nextBestAction: {
        label: "Configure Pricing at /school/fee-structures",
        href: "/school/fee-structures",
      },
    },
    {
      key: "timetable-bell-schedule",
      title: "Timetable & Bell Schedule",
      description:
        "Daily bell schedule period slots and section timetable published coverage.",
      href: "/academics/timetable/generator",
      status:
        isBellScheduleComplete && isSectionsWithTimetableComplete
          ? ("COMPLETE" as const)
          : isBellScheduleComplete || sectionsWithTimetableCount > 0
            ? ("PARTIAL" as const)
            : ("NOT_STARTED" as const),
      metric: `${bellScheduleCount} Periods • ${sectionsWithTimetableCount}/${totalActiveSections} Timetables`,
      nextBestAction: {
        label: "Open Timetable Builder",
        href: "/academics/timetable/generator",
      },
    },
    {
      key: "enrollment-allocations",
      title: "Enrollment & Allocations",
      description:
        "Active enrolled students and subject-teacher section assignments.",
      href: "/students",
      secondaryHref: "/academics",
      secondaryLabel: "Allocations",
      status:
        isStudentEnrollmentComplete && isTeacherAllocationsComplete
          ? ("COMPLETE" as const)
          : isStudentEnrollmentComplete || activeTeacherAllocationsCount > 0
            ? ("PARTIAL" as const)
            : ("NOT_STARTED" as const),
      metric: `${enrolledStudentsCount} Students • ${activeTeacherAllocationsCount} Allocations`,
      nextBestAction: {
        label: "Open Universal Import",
        href: "/school/import-center",
      },
    },
    {
      key: "hr-payroll",
      title: "HR Salary Grades",
      description: "Salary templates, standard allowances, and deductions.",
      href: "/hr",
      status:
        salaryTemplatesCount > 0
          ? ("COMPLETE" as const)
          : ("NOT_STARTED" as const),
      metric: `${salaryTemplatesCount} Templates Defined`,
    },
    {
      key: "calendar-holidays",
      title: "Holidays & Closures",
      description: "National, gazetted, and school-specific holiday schedule.",
      href: "/academics/setup/calendar",
      status:
        holidaysCount > 0 ? ("COMPLETE" as const) : ("NOT_STARTED" as const),
      metric: `${holidaysCount} Holidays Scheduled`,
    },
  ];

  return {
    isProvisioned: !!provision,
    provisionedAt: provision?.provisionedAt
      ? new Date(provision.provisionedAt).toISOString()
      : undefined,
    blueprintVersion: provision?.blueprintVersion,
    configurationScore,
    operationalScore,
    overallScore: configurationScore,
    isOperationallyReady,
    classesCount,
    sectionsCount: totalActiveSections,
    subjectsCount,
    feeHeadsCount: totalActiveFeeHeads,
    salaryTemplatesCount,
    holidaysCount,
    hasActiveAcademicYear: hasActiveYear,
    bellScheduleCount,
    totalActiveSections,
    sectionsWithTimetableCount,
    pricedFeeHeadsCount,
    unpricedFeeHeadsCount,
    activeTeacherAllocationsCount,
    enrolledStudentsCount,
    configurationMilestones,
    operationalMilestones,
    categories,
  };
}

// ─── Board Profile & Board Switch ─────────────────────────────────────────────

export async function getBoardProfilePageData() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  const initialProfile = await withTenant(school.id, async (tx) => {
    const [schoolRow, profiles, classRows, classBoardRows] = await Promise.all([
      tx.query.schools.findFirst({
        where: eq(schools.id, school.id),
        columns: { board: true, udiseCode: true },
      }),
      tx.query.boardProfiles.findMany({
        where: eq(boardProfiles.schoolId, school.id),
      }),
      tx.query.classes.findMany({
        where: and(eq(classes.schoolId, school.id), eq(classes.isActive, true)),
        orderBy: [asc(classes.sortOrder)],
        columns: { id: true, displayName: true },
      }),
      tx.query.classBoards.findMany({
        where: eq(classBoards.schoolId, school.id),
      }),
    ]);

    const active = profiles.find((p) => p.isActive) || profiles[0] || null;
    return {
      activeBoard: (active?.board || schoolRow?.board || "CBSE") as
        | "CBSE"
        | "ICSE"
        | "STATE_BOARD"
        | "IGCSE"
        | "IB",
      udiseCode: active?.udiseCode || schoolRow?.udiseCode || "",
      affiliationNumber: active?.affiliationNumber || "",
      boardSchoolCode: active?.boardSchoolCode || "",
      examCenterCode: active?.examCenterCode || "",
      indexNumber: active?.indexNumber || "",
      statePortalCode: active?.statePortalCode || "",
      cwsnPortalEnabled: Boolean(active?.cwsnPortalEnabled),
      classes: classRows,
      classBoards: classBoardRows.map((cb) => ({
        classId: cb.classId,
        board: cb.board,
      })),
    };
  });

  return {
    initialProfile,
    blueprintVersion: BLUEPRINT_VERSION,
  };
}

export async function saveBoardProfileAction(input: BoardProfileInput) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const parsed = boardProfileInputSchema.parse(input);
    const settingsObj = (parsed.settings ?? {}) as Record<string, unknown>;
    const stateCode =
      typeof settingsObj.stateCode === "string" ? settingsObj.stateCode : null;
    const onboardingCheck = validateBoardOnboardingInput({
      board: parsed.board,
      udiseCode: parsed.udiseCode ?? null,
      affiliationNumber: parsed.affiliationNumber ?? null,
      stateCode,
    });
    if (!onboardingCheck.valid) {
      return {
        success: false as const,
        error: onboardingCheck.errors.join(" "),
      };
    }

    const enrichedSettings = {
      ...settingsObj,
      ...(onboardingCheck.statePack ? { statePack: onboardingCheck.statePack } : {}),
      languageRuleMode:
        settingsObj.languageRuleMode === "BLOCK" ? "BLOCK" : "WARN",
    };

    await upsertBoardProfile(
      school.id,
      {
        board: parsed.board,
        udiseCode: parsed.udiseCode ?? null,
        affiliationNumber: parsed.affiliationNumber ?? null,
        boardSchoolCode: parsed.boardSchoolCode ?? null,
        examCenterCode: parsed.examCenterCode ?? null,
        indexNumber: parsed.indexNumber ?? null,
        statePortalCode: parsed.statePortalCode ?? null,
        cwsnPortalEnabled: parsed.cwsnPortalEnabled,
        settings: enrichedSettings,
      },
      {
        userId: ctx.userId,
        email: ctx.email || "admin@schoolmitra.internal",
        role: ctx.role,
      },
    );
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to save board profile",
    };
  }
}

export async function saveClassBoardAction(input: {
  classId: string;
  board: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
}) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const parsed = classBoardInputSchema.parse(input);
    await upsertClassBoard(school.id, parsed.classId, parsed.board, {
      userId: ctx.userId,
      email: ctx.email || "admin@schoolmitra.internal",
      role: ctx.role,
    });
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to save class board",
    };
  }
}

export async function getBoardSwitchPageData() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  const data = await withTenant(school.id, async (tx) => {
    const [schoolRow, yearRows] = await Promise.all([
      tx.query.schools.findFirst({
        where: eq(schools.id, school.id),
        columns: { board: true, provisioningManifest: true },
      }),
      tx.query.academicYears.findMany({
        where: and(
          eq(academicYears.schoolId, school.id),
          eq(academicYears.isActive, false),
          eq(academicYears.isLocked, false),
        ),
        orderBy: [desc(academicYears.startDate)],
        columns: { id: true, label: true, startDate: true, endDate: true },
      }),
    ]);

    return {
      currentBoard: schoolRow?.board || "CBSE",
      pendingSwitch:
        (schoolRow?.provisioningManifest as Record<string, unknown> | null)
          ?.pendingBoardSwitch || null,
      futureYears: yearRows.map((y) => ({
        id: y.id,
        label: y.label,
        startDate: y.startDate.toISOString().slice(0, 10),
        endDate: y.endDate.toISOString().slice(0, 10),
      })),
    };
  });

  return {
    ...data,
    canApprove: ctx.role === "PRINCIPAL" || ctx.role === "SUPER_ADMIN",
  };
}

export async function previewBoardSwitchAction(input: {
  targetAcademicYearId: string;
  targetBoard: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
}) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const parsed = boardSwitchInputSchema.parse(input);
    const diff = await previewBoardSwitch(
      school.id,
      parsed.targetAcademicYearId,
      parsed.targetBoard,
    );
    return { success: true as const, diff };
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error ? err.message : "Failed to preview board switch",
    };
  }
}

export async function executeBoardSwitchAction(input: {
  targetAcademicYearId: string;
  targetBoard: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
}) {
  try {
    const ctx = await requireAuth(["SUPER_ADMIN", "PRINCIPAL"] as const);
    const school = await requireSchool(ctx);
    const parsed = boardSwitchInputSchema.parse(input);
    const scheduled = await executeBoardSwitch(
      school.id,
      parsed.targetAcademicYearId,
      parsed.targetBoard,
      {
        userId: ctx.userId,
        email: ctx.email || "principal@schoolmitra.internal",
        role: ctx.role,
      },
    );
    return { success: true as const, scheduled };
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error ? err.message : "Failed to schedule board switch",
    };
  }
}

// ─── Data Export Archive ──────────────────────────────────────────────────────

async function requireExportAccess(
  allowedRoles: ("SUPER_ADMIN" | "SCHOOL_ADMIN" | "PRINCIPAL")[],
) {
  const ctx = await requireAuth(allowedRoles);
  const school = await requireSchool(ctx);
  return {
    school,
    actor: {
      userId: ctx.userId,
      role: ctx.role,
      email: ctx.email,
    },
    role: ctx.role,
  };
}

export async function getDataExportPageData() {
  const { school, actor, role } = await requireExportAccess([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  const [ayRows, jobs] = await Promise.all([
    withTenant(school.id, (tx) =>
      tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, school.id),
        orderBy: [desc(academicYears.startDate)],
      }),
    ),
    listDataExportJobsWithProgress(school.id, actor),
  ]);

  return {
    userRole: role,
    academicYears: ayRows.map((a) => ({
      id: a.id,
      label: a.label,
      isActive: a.isActive,
    })),
    initialJobs: jobs,
  };
}

export async function estimateExportAction(scopeYears: "ALL" | string[]) {
  const { school, actor } = await requireExportAccess([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  return estimateSchoolDataExport(school.id, scopeYears, actor);
}

export async function requestAndStartExportAction(input: {
  mode: DataExportMode;
  purpose?: string | undefined;
  scopeYears: "ALL" | string[];
}) {
  const { school, actor } = await requireExportAccess([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  const res = await requestDataExportJob(
    school.id,
    {
      mode: input.mode,
      scopeYears: input.scopeYears,
      ...(input.purpose !== undefined ? { purpose: input.purpose } : {}),
    },
    actor,
  );

  if (!res.success) {
    return res;
  }

  if (res.job.status === "QUEUED") {
    launchDataExportJobInBackground(res.job.id, school.id);
  }

  return res;
}

export async function approveFullExportAction(jobId: string) {
  const { school, actor } = await requireExportAccess([
    "SUPER_ADMIN",
    "PRINCIPAL",
  ]);
  const updated = await approveFullDataExportJob(school.id, jobId, actor);
  launchDataExportJobInBackground(updated.id, school.id);
  return updated;
}

export async function retryResumeExportAction(jobId: string) {
  const { school, actor } = await requireExportAccess([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  const queued = await prepareRetryDataExportJob(school.id, jobId, actor);
  launchDataExportJobInBackground(queued.id, school.id);
  return queued;
}

export async function cancelExportJobAction(jobId: string) {
  const { school, actor } = await requireExportAccess([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  return cancelDataExportJob(school.id, jobId, actor);
}

export async function getExportDownloadAction(jobId: string) {
  const { school, actor } = await requireExportAccess([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ]);
  return getExportDownloadUrl(school.id, jobId, actor);
}

// ─── Exam Types ───────────────────────────────────────────────────────────────

const CreateExamTypeSchema = z.object({
  name: z.string().min(2, "Name must be at least 2 characters"),
  code: z.string().min(1, "Code is required"),
  examType: z.enum(["UNIT_TEST", "HALF_YEARLY", "ANNUAL", "PRE_BOARD"]),
  weightagePercent: z.number().min(0).max(100),
});

export async function getExamTypesPageData() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  const items = await withTenant(school.id, (tx) =>
    tx.query.examTypes.findMany({
      where: eq(examTypes.schoolId, school.id),
      orderBy: (t, { asc: ascFn }) => [ascFn(t.name)],
    }),
  );

  return { examTypes: items };
}

export async function createExamType(
  input: z.infer<typeof CreateExamTypeSchema>,
) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const parsed = CreateExamTypeSchema.parse(input);

    const [created] = await withTenant(school.id, (tx) =>
      tx
        .insert(examTypes)
        .values({
          schoolId: school.id,
          name: parsed.name,
          code: parsed.code.toUpperCase(),
          examType: parsed.examType,
          weightagePercent: parsed.weightagePercent.toFixed(2),
          isActive: true,
          createdAt: new Date(),
          updatedAt: new Date(),
        })
        .returning(),
    );

    return { success: true, examType: created };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return { success: false, message };
  }
}

export async function deleteExamType(id: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);

    const deleted = await withTenant(school.id, async (tx) => {
      const existing = await tx.query.examTypes.findFirst({
        where: and(eq(examTypes.id, id), eq(examTypes.schoolId, school.id)),
      });
      if (!existing) {
        return false;
      }
      await tx
        .delete(examTypes)
        .where(and(eq(examTypes.id, id), eq(examTypes.schoolId, school.id)));
      return true;
    });

    if (!deleted) {
      return { success: false, message: "Exam type not found" };
    }

    return { success: true };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return { success: false, message };
  }
}

// ─── Grading Rules ────────────────────────────────────────────────────────────

export type ClassGroupValue =
  | "NURSERY_UKG"
  | "CLASS_1_5"
  | "CLASS_6_8"
  | "CLASS_9_10"
  | "CLASS_11_12";

const GradeRuleSchema = z.object({
  minPercent: z.number().min(0).max(100),
  maxPercent: z.number().min(0).max(100),
  grade: z.string().min(1),
  gradePoint: z.number().min(0).max(10),
  description: z.string().optional(),
});

export async function getGradingPageData() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  const allRules = await withTenant(school.id, (tx) =>
    tx.query.gradeRules.findMany({
      where: eq(gradeRules.schoolId, school.id),
      orderBy: (t, { asc: ascFn }) => [
        ascFn(t.classGroup),
        ascFn(t.minPercent),
      ],
    }),
  );

  return {
    schoolId: school.id,
    existingRules: allRules.map((r) => ({
      id: r.id,
      classGroup: r.classGroup as ClassGroupValue,
      minPercent: parseFloat(r.minPercent),
      maxPercent: parseFloat(r.maxPercent),
      grade: r.grade,
      gradePoint: parseFloat(r.gradePoint),
      description: r.description ?? "",
    })),
  };
}

export async function saveGradeRules(input: {
  classGroup: ClassGroupValue;
  rules: Array<z.infer<typeof GradeRuleSchema>>;
}) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const schoolId = school.id;

    await withTenant(schoolId, async (tx) => {
      await tx
        .delete(gradeRules)
        .where(
          and(
            eq(gradeRules.schoolId, schoolId),
            eq(gradeRules.classGroup, input.classGroup),
          ),
        );

      if (input.rules.length > 0) {
        const validatedRules = input.rules.map((r) => {
          const parsed = GradeRuleSchema.parse(r);
          return {
            schoolId,
            classGroup: input.classGroup,
            minPercent: parsed.minPercent.toFixed(2),
            maxPercent: parsed.maxPercent.toFixed(2),
            grade: parsed.grade.toUpperCase(),
            gradePoint: parsed.gradePoint.toFixed(2),
            description: parsed.description ?? null,
            isActive: true,
            createdAt: new Date(),
            updatedAt: new Date(),
          };
        });

        await tx.insert(gradeRules).values(validatedRules);
      }
    });

    return {
      success: true,
      message: `Saved ${input.rules.length} grade rules`,
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return { success: false, message };
  }
}

export async function seedCBSERules({
  classGroup,
}: {
  classGroup: ClassGroupValue;
}) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const schoolId = school.id;
    const cbseRules = getCBSEDefaultRules();

    const inserted = await withTenant(schoolId, async (tx) => {
      await tx
        .delete(gradeRules)
        .where(
          and(
            eq(gradeRules.schoolId, schoolId),
            eq(gradeRules.classGroup, classGroup),
          ),
        );

      return await tx
        .insert(gradeRules)
        .values(
          cbseRules.map((r) => ({
            schoolId,
            classGroup,
            minPercent: r.minPercent.toFixed(2),
            maxPercent: r.maxPercent.toFixed(2),
            grade: r.grade,
            gradePoint: r.gradePoint.toFixed(2),
            description: r.description ?? null,
            isActive: true,
            createdAt: new Date(),
            updatedAt: new Date(),
          })),
        )
        .returning();
    });

    return {
      success: true,
      rules: inserted.map((r) => ({
        id: r.id,
        classGroup: r.classGroup,
        minPercent: parseFloat(r.minPercent),
        maxPercent: parseFloat(r.maxPercent),
        grade: r.grade,
        gradePoint: parseFloat(r.gradePoint),
        description: r.description ?? "",
      })),
    };
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return { success: false, message };
  }
}

// ─── Report Card Templates ────────────────────────────────────────────────────

export async function getReportCardsPageData() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const [schoolRow, templates] = await Promise.all([
      tx.query.schools.findFirst({
        where: eq(schools.id, school.id),
        columns: { board: true },
      }),
      tx.query.reportCardTemplates.findMany({
        where: eq(reportCardTemplates.schoolId, school.id),
        orderBy: [desc(reportCardTemplates.createdAt)],
      }),
    ]);

    return {
      defaultBoard: (schoolRow?.board || "CBSE") as
        | "CBSE"
        | "ICSE"
        | "STATE_BOARD"
        | "IGCSE"
        | "IB",
      templates: templates.map((t) => ({
        id: t.id,
        board: t.board,
        classCategory: t.classCategory,
        templateKey: t.templateKey,
        isDefault: t.isDefault,
      })),
    };
  });
}

export async function saveReportCardTemplateAction(input: {
  board: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
  classCategory: string;
  templateKey:
    | "CBSE_9PT_COSCHOLASTIC"
    | "ICSE_PERCENTAGE_PROJECT"
    | "STATE_MARKS_DIVISION"
    | "IGCSE_GRADES_COURSEWORK"
    | "IB_CRITERION_DP"
    | "PARAKH_HPC"
    | "CUSTOM";
  layoutJson: Record<string, unknown>;
  isDefault: boolean;
}) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const parsed = upsertReportCardTemplateSchema.parse(input);

    await withTenant(school.id, async (tx) => {
      if (parsed.isDefault) {
        await tx
          .update(reportCardTemplates)
          .set({ isDefault: false, updatedAt: new Date() })
          .where(
            and(
              eq(reportCardTemplates.schoolId, school.id),
              eq(reportCardTemplates.board, parsed.board),
              eq(reportCardTemplates.classCategory, parsed.classCategory),
              eq(reportCardTemplates.isDefault, true),
            ),
          );
      }

      const [created] = await tx
        .insert(reportCardTemplates)
        .values({
          schoolId: school.id,
          board: parsed.board,
          classCategory: parsed.classCategory,
          templateKey: parsed.templateKey,
          layoutJson: parsed.layoutJson,
          isDefault: parsed.isDefault,
        })
        .returning();

      await tx.insert(auditLogs).values({
        schoolId: school.id,
        userId: ctx.userId,
        userEmail: ctx.email || "admin@schoolmitra.internal",
        userRole: ctx.role,
        action: "WRITE",
        tableName: "report_card_templates",
        recordId: created?.id || school.id,
        purposeId: "report_card_template_save",
        ipAddress: "0.0.0.0",
        userAgent: "ReportCardTemplatesAction",
        metadata: {
          board: parsed.board,
          classCategory: parsed.classCategory,
          templateKey: parsed.templateKey,
        },
      });
    });

    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Failed to save template",
    };
  }
}
