import { db, withTenant } from "@schoolmitra/database";
import {
  classes,
  sections,
  subjects,
  classSubjects,
  sectionSubjectTeachers,
  assignments,
  assignmentSubmissions,
  lessonPlans,
  syllabusTopics,
  timetablePeriods,
  timetableSubstitutions,
  rooms,
  schools,
  auditLogs,
  domainEvents,
} from "@schoolmitra/database/schema";
import { eq, and, isNull, count, asc } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import {
  AcademicsActor,
  getActiveAcademicYear,
  verifyTeacherAccessToClassSubject,
} from "./academicsAuthHelper";
import {
  getCanonicalTeachingStaff,
  getTeachingStaffAvailability,
} from "@/lib/hr/teachingStaffService";
import {
  upsertClassTeacherAssignmentCore,
  checkClassTeacherConflictCore,
  setClassSubjectLead,
} from "@/lib/hr/teacherAllocationCore";
import { validateSectionRoom } from "@/lib/roomsService";
import { getClientRequestContext } from "@/lib/requestContext";
import { clearTeacherScopeCache } from "@/lib/teacherEventEngine/scopeResolver";
import { scanContentForPII } from "@/lib/pii/scanEnforcement";
import { logAuditEvent } from "@/lib/auditLogger";

const ADMIN_ROLES = new Set(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);

function assertAdmin(actor: AcademicsActor) {
  if (!ADMIN_ROLES.has(actor.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Access Denied: Administrative role required.",
    });
  }
}

export async function getAcademicsHubPageData(actor: AcademicsActor) {
  const schoolId = actor.schoolId;
  const [activeYear, teachingStaff] = await Promise.all([
    getActiveAcademicYear(schoolId).catch(() => null),
    getCanonicalTeachingStaff(schoolId).catch(() => []),
  ]);

  const teachersList = teachingStaff.map((t) => ({
    id: t.id,
    email: t.email,
    name: t.name,
    displayName: `${t.name} (${t.employeeCode})`,
    employeeCode: t.employeeCode,
    designationName: t.designationName,
    departmentName: t.departmentName,
    qualification: t.qualification ?? null,
    isOnLeave: t.isOnLeave,
  }));

  const tenantData = await withTenant(schoolId, async (tx) => {
    const [classroomsList, subjectsList, mappingsList, pendingSubsResult, roomsList] =
      await Promise.all([
        tx.query.classes.findMany({
          where: and(eq(classes.schoolId, schoolId), eq(classes.isActive, true)),
          orderBy: [classes.sortOrder],
          with: {
            sections: {
              where: and(eq(sections.schoolId, schoolId), eq(sections.isActive, true)),
            },
          },
        }),
        tx.query.subjects.findMany({
          where: and(eq(subjects.schoolId, schoolId), eq(subjects.isActive, true)),
          orderBy: [subjects.name],
        }),
        tx.query.classSubjects.findMany({
          where: eq(classSubjects.schoolId, schoolId),
          with: {
            class: true,
            subject: true,
            sectionSubjectTeachers: {
              where: and(
                eq(sectionSubjectTeachers.schoolId, schoolId),
                eq(sectionSubjectTeachers.isActive, true),
                isNull(sectionSubjectTeachers.effectiveTo),
              ),
              with: {
                teacher: { columns: { id: true, email: true } },
                section: { columns: { id: true, name: true } },
              },
            },
          },
        }),
        tx
          .select({ c: count() })
          .from(timetableSubstitutions)
          .where(
            and(
              eq(timetableSubstitutions.schoolId, schoolId),
              eq(timetableSubstitutions.status, "PENDING"),
            ),
          )
          .catch(() => [{ c: 0 }]),
        tx.query.rooms.findMany({
          where: and(
            eq(rooms.schoolId, schoolId),
            eq(rooms.isActive, true),
            isNull(rooms.deletedAt),
          ),
          columns: {
            id: true,
            code: true,
            name: true,
            roomType: true,
            capacity: true,
            isExamUsable: true,
          },
          orderBy: [asc(rooms.building), asc(rooms.floor), asc(rooms.code)],
        }),
      ]);

    const activePeriodRows = await tx
      .select({ sectionId: timetablePeriods.sectionId, c: count() })
      .from(timetablePeriods)
      .where(
        and(
          eq(timetablePeriods.schoolId, schoolId),
          eq(timetablePeriods.isActive, true),
        ),
      )
      .groupBy(timetablePeriods.sectionId)
      .catch(() => [] as Array<{ sectionId: string; c: number }>);

    const periodCountBySection = new Map<string, number>();
    for (const r of activePeriodRows) {
      periodCountBySection.set(r.sectionId, Number(r.c ?? 0));
    }

    const timetableCountByClass: Record<string, number> = {};
    for (const cls of classroomsList) {
      let total = 0;
      for (const sec of cls.sections || []) {
        total += periodCountBySection.get(sec.id) ?? 0;
      }
      timetableCountByClass[cls.id] = total;
    }

    return {
      classroomsList,
      subjectsList,
      mappingsList,
      pendingSubstitutionsCount: Number(pendingSubsResult[0]?.c ?? 0),
      roomsList,
      timetableCountByClass,
    };
  });

  const filteredMappings =
    actor.role === "TEACHER"
      ? tenantData.mappingsList.filter((m: any) => m.assignedTeacherId === actor.userId)
      : tenantData.mappingsList;

  return {
    activeYear,
    teachersList,
    classroomsList: tenantData.classroomsList,
    subjectsList: tenantData.subjectsList,
    mappingsList: filteredMappings,
    pendingSubstitutionsCount: tenantData.pendingSubstitutionsCount,
    roomsList: tenantData.roomsList,
    timetableCountByClass: tenantData.timetableCountByClass,
  };
}

export async function getMappingPageData(schoolId: string) {
  const [teachingStaff, tenantData] = await Promise.all([
    getCanonicalTeachingStaff(schoolId).catch(() => []),
    withTenant(schoolId, async (tx) => {
      const [schoolRow, classroomsList, subjectsList, mappingsList] = await Promise.all([
        tx.query.schools.findFirst({
          where: eq(schools.id, schoolId),
          columns: { featureFlags: true },
        }),
        tx.query.classes.findMany({
          where: and(eq(classes.schoolId, schoolId), eq(classes.isActive, true)),
          orderBy: [classes.sortOrder],
          with: {
            sections: {
              where: and(eq(sections.schoolId, schoolId), eq(sections.isActive, true)),
              orderBy: [sections.name],
            },
          },
        }),
        tx.query.subjects.findMany({
          where: and(eq(subjects.schoolId, schoolId), eq(subjects.isActive, true)),
          orderBy: [subjects.name],
        }),
        tx.query.classSubjects.findMany({
          where: eq(classSubjects.schoolId, schoolId),
          with: {
            class: true,
            subject: true,
            sectionSubjectTeachers: {
              where: and(
                eq(sectionSubjectTeachers.schoolId, schoolId),
                eq(sectionSubjectTeachers.isActive, true),
                isNull(sectionSubjectTeachers.effectiveTo),
              ),
              with: {
                teacher: { columns: { id: true, email: true } },
                section: { columns: { id: true, name: true } },
              },
            },
          },
        }),
      ]);

      const configuredMaxPeriods = Number(
        (schoolRow?.featureFlags as any)?.teacherMaxPeriodsPerWeek,
      );
      const teacherMaxPeriodsPerWeek =
        Number.isFinite(configuredMaxPeriods) && configuredMaxPeriods > 0
          ? configuredMaxPeriods
          : 30;

      return { classroomsList, subjectsList, mappingsList, teacherMaxPeriodsPerWeek };
    }),
  ]);

  const teachers = teachingStaff.map((t) => ({
    id: t.id,
    email: t.email,
    name: t.name,
    displayName: `${t.name} (${t.employeeCode})`,
    departmentName: t.departmentName,
    designationName: t.designationName,
    qualification: t.qualification ?? null,
    isOnLeave: Boolean(t.isOnLeave),
  }));

  return {
    teachers,
    ...tenantData,
  };
}

export async function getSubjectsCatalogPageData(schoolId: string) {
  return await withTenant(schoolId, async (tx) => {
    return tx.query.subjects.findMany({
      where: and(eq(subjects.schoolId, schoolId), eq(subjects.isActive, true)),
      orderBy: [subjects.name],
    });
  });
}

const SUBJECT_SYNONYMS: Array<{ test: RegExp; matchers: RegExp }> = [
  {
    test: /\b(math|maths|mathematics)\b/i,
    matchers: /\b(math|maths|mathematics|msc\s*math|b\.?sc.*math)\b/i,
  },
  {
    test: /\b(sci|science|general science|evs)\b/i,
    matchers: /\b(sci|science|physics|chemistry|biology|evs|b\.?sc|m\.?sc)\b/i,
  },
  { test: /\b(phy|physics)\b/i, matchers: /\b(phy|physics|science)\b/i },
  { test: /\b(chem|chemistry)\b/i, matchers: /\b(chem|chemistry|science)\b/i },
  {
    test: /\b(bio|biology|botany|zoology)\b/i,
    matchers: /\b(bio|biology|botany|zoology|life science|science)\b/i,
  },
  { test: /\b(eng|english|literature)\b/i, matchers: /\b(eng|english|literature|elt)\b/i },
  { test: /\b(hin|hindi)\b/i, matchers: /\b(hin|hindi|sanskrit)\b/i },
  { test: /\b(skt|sanskrit)\b/i, matchers: /\b(skt|sanskrit|hindi)\b/i },
  {
    test: /\b(sst|social|history|geography|civics|political)\b/i,
    matchers: /\b(sst|social|history|geography|civics|political|humanities)\b/i,
  },
  {
    test: /\b(comp|cs|computer|informatics|it)\b/i,
    matchers: /\b(comp|cs|computer|informatics|mca|bca|b\.?tech|it)\b/i,
  },
  {
    test: /\b(acc|accountancy|commerce|business|bst|economics|eco)\b/i,
    matchers: /\b(acc|accountancy|commerce|business|economics|b\.?com|m\.?com)\b/i,
  },
  {
    test: /\b(pe|ped|physical|sports|yoga)\b/i,
    matchers: /\b(pe|ped|physical|sports|b\.?p\.?ed|m\.?p\.?ed|yoga)\b/i,
  },
  {
    test: /\b(art|drawing|craft|music|dance)\b/i,
    matchers: /\b(art|fine art|drawing|craft|music|dance)\b/i,
  },
];

function matchesSubjectQualification(
  subject: { name: string; code: string },
  teacherMeta: string,
): boolean {
  const subjText = `${subject.name} ${subject.code}`.toLowerCase();
  const normMeta = teacherMeta.toLowerCase();

  for (const syn of SUBJECT_SYNONYMS) {
    if (syn.test.test(subjText) && syn.matchers.test(normMeta)) {
      return true;
    }
  }

  const tokens = subjText
    .split(/[^a-z0-9]+/)
    .filter((tok) => tok.length >= 3 && !["the", "and", "for", "sub"].includes(tok));
  return tokens.some((tok) => normMeta.includes(tok));
}

export async function getEligibleTeachers(
  schoolId: string,
  params: { classBlock?: string | undefined; subjectId?: string | null | undefined },
) {
  const classBlock = params.classBlock || "all";
  const subjectId = params.subjectId || null;

  const [allTeachers, subjectRecord] = await Promise.all([
    getTeachingStaffAvailability(schoolId),
    subjectId
      ? withTenant(schoolId, async (tx) =>
          tx.query.subjects.findFirst({
            where: and(eq(subjects.id, subjectId), eq(subjects.schoolId, schoolId)),
            columns: { id: true, name: true, code: true },
          }),
        )
      : Promise.resolve(null),
  ]);

  const PRE_PRIMARY_REGEX =
    /pre-primary|pre primary|nursery|lkg|ukg|kindergarten|early childhood|playgroup|pp1|pp2/i;
  const PRIMARY_REGEX = /primary|elementary|class 1|class 2|class 3|class 4|class 5/i;
  const MIDDLE_REGEX = /middle|junior high|class 6|class 7|class 8/i;
  const HIGH_SCHOOL_REGEX =
    /high school|secondary|senior|class 9|class 10|board/i;
  const SENIOR_SPECIALIST_REGEX =
    /high school|secondary|senior secondary|physics|chemistry|biology|higher math/i;

  let prePrimaryCount = 0;

  const evaluated = allTeachers.map((t) => {
    const blockMeta = `${t.departmentName} ${t.designationName}`.toLowerCase();
    const qualMeta =
      `${t.qualification || ""} ${t.departmentName} ${t.designationName}`.toLowerCase();

    let blockRecommended = classBlock === "all";
    let blockReason = classBlock === "all" ? "General Faculty" : "School Faculty";

    if (classBlock === "pre_primary") {
      if (PRE_PRIMARY_REGEX.test(blockMeta)) {
        blockRecommended = true;
        blockReason = "Pre-Primary Faculty Specialist";
        prePrimaryCount++;
      } else if (
        PRIMARY_REGEX.test(blockMeta) &&
        !SENIOR_SPECIALIST_REGEX.test(blockMeta)
      ) {
        blockRecommended = true;
        blockReason = "Primary & Foundational Staff";
      }
    } else if (classBlock === "primary") {
      if (PRIMARY_REGEX.test(blockMeta)) {
        blockRecommended = true;
        blockReason = "Primary School Faculty";
      }
    } else if (classBlock === "middle_school") {
      if (MIDDLE_REGEX.test(blockMeta)) {
        blockRecommended = true;
        blockReason = "Middle School Faculty";
      }
    } else if (classBlock === "high_school") {
      if (
        HIGH_SCHOOL_REGEX.test(blockMeta) ||
        SENIOR_SPECIALIST_REGEX.test(blockMeta)
      ) {
        blockRecommended = true;
        blockReason = "High School & Board Subject Specialist";
      }
    }

    let subjectMatched = true;
    let outOfSubjectMatch = false;
    let matchReason = blockReason;

    if (subjectRecord) {
      subjectMatched = matchesSubjectQualification(subjectRecord, qualMeta);
      outOfSubjectMatch = !subjectMatched;
      if (subjectMatched) {
        matchReason =
          classBlock === "all"
            ? `Subject Match (${subjectRecord.name})`
            : `${blockReason} · Subject Match (${subjectRecord.name})`;
      } else {
        matchReason = `Out-of-subject match (${t.departmentName || t.designationName}; override reason recommended)`;
      }
    }

    if (t.isOnLeave) {
      matchReason = `${matchReason} · On approved leave${t.leaveEndDate ? ` until ${t.leaveEndDate}` : ""}`;
    }

    const isRecommended =
      !t.isOnLeave &&
      (classBlock === "all" ? subjectMatched : blockRecommended && subjectMatched);

    return {
      id: t.id,
      name: t.name,
      email: t.email,
      employeeCode: t.employeeCode,
      departmentName: t.departmentName,
      designationName: t.designationName,
      qualification: t.qualification ?? null,
      isOnLeave: t.isOnLeave,
      ...(t.leaveEndDate ? { leaveEndDate: t.leaveEndDate } : {}),
      isRecommended,
      outOfSubjectMatch,
      matchReason,
    };
  });

  let filtered = evaluated;
  if (classBlock === "pre_primary" && prePrimaryCount > 0) {
    filtered = evaluated.filter((t) => {
      const meta = `${t.departmentName} ${t.designationName}`.toLowerCase();
      return !SENIOR_SPECIALIST_REGEX.test(meta) || t.isRecommended;
    });
  }

  filtered.sort((a, b) => {
    if (a.isOnLeave !== b.isOnLeave) return a.isOnLeave ? 1 : -1;
    if (a.isRecommended !== b.isRecommended) return a.isRecommended ? -1 : 1;
    if (a.outOfSubjectMatch !== b.outOfSubjectMatch)
      return a.outOfSubjectMatch ? 1 : -1;
    return a.name.localeCompare(b.name);
  });

  return {
    success: true as const,
    count: filtered.length,
    subject: subjectRecord
      ? { id: subjectRecord.id, name: subjectRecord.name, code: subjectRecord.code }
      : null,
    teachers: filtered,
  };
}

export async function getClassrooms(schoolId: string) {
  return await withTenant(schoolId, async (tx) => {
    return tx.query.classes.findMany({
      where: and(eq(classes.schoolId, schoolId), eq(classes.isActive, true)),
      orderBy: [classes.sortOrder],
      with: {
        sections: {
          where: and(eq(sections.schoolId, schoolId), eq(sections.isActive, true)),
        },
      },
    });
  });
}

export async function getTeachersList(schoolId: string) {
  const teachingStaff = await getCanonicalTeachingStaff(schoolId);
  return teachingStaff.map((t) => ({
    id: t.id,
    email: t.email,
    name: t.name,
    displayName: `${t.name} (${t.employeeCode})`,
    employeeCode: t.employeeCode,
    designationName: t.designationName,
    departmentName: t.departmentName,
    qualification: t.qualification,
    isOnLeave: t.isOnLeave,
  }));
}

export async function saveClassroom(
  actor: AcademicsActor,
  data: {
    id?: string | undefined;
    gradeLevel: any;
    displayName: string;
    sortOrder: number;
  },
) {
  assertAdmin(actor);
  const activeYear = await getActiveAcademicYear(actor.schoolId);

  await withTenant(actor.schoolId, async (tx) => {
    if (data.id) {
      await tx
        .update(classes)
        .set({
          gradeLevel: data.gradeLevel,
          displayName: data.displayName,
          sortOrder: data.sortOrder,
          updatedAt: new Date(),
        })
        .where(
          and(eq(classes.id, data.id), eq(classes.schoolId, actor.schoolId)),
        );
    } else {
      await tx.insert(classes).values({
        schoolId: actor.schoolId,
        academicYearId: activeYear.id,
        gradeLevel: data.gradeLevel,
        displayName: data.displayName,
        sortOrder: data.sortOrder,
      });
    }
  });

  return { success: true };
}

export async function saveSection(
  actor: AcademicsActor,
  data: {
    id?: string | undefined;
    classId: string;
    name: string;
    capacity?: number | undefined;
    classTeacherId?: string | null | undefined;
    roomId?: string | null | undefined;
    roomNumber?: string | null | undefined;
    forceTransfer?: boolean | undefined;
  },
) {
  assertAdmin(actor);
  const schoolId = actor.schoolId;

  if (data.id && data.classTeacherId && !data.forceTransfer) {
    const conflict = await checkClassTeacherConflictCore(
      schoolId,
      data.classTeacherId,
      data.id,
    );
    if (conflict) {
      return { success: false, conflict, error: conflict.message };
    }
  }

  const reqCtx = getClientRequestContext();
  const saveRes = await withTenant(schoolId, async (tx) => {
    const cls = await tx.query.classes.findFirst({
      where: and(eq(classes.id, data.classId), eq(classes.schoolId, schoolId)),
    });
    if (!cls) {
      throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid class specified" });
    }

    const capacityVal = data.capacity ?? 40;
    let roomIdUpdate: string | null | undefined = undefined;
    let roomNumberVal: string | null | undefined =
      data.roomNumber !== undefined ? data.roomNumber || null : undefined;

    if (data.roomId) {
      const validRoom = await validateSectionRoom(tx, schoolId, data.roomId);
      roomIdUpdate = validRoom.id;
      roomNumberVal = validRoom.code;
    } else if (data.roomId === null) {
      roomIdUpdate = null;
      if (data.roomNumber === undefined) {
        roomNumberVal = null;
      }
    }

    let resolvedSectionId: string | undefined = data.id;
    if (data.id) {
      await tx
        .update(sections)
        .set({
          name: data.name,
          capacity: capacityVal,
          ...(data.classTeacherId !== undefined
            ? { classTeacherId: data.classTeacherId || null }
            : {}),
          ...(roomIdUpdate !== undefined ? { roomId: roomIdUpdate } : {}),
          ...(roomNumberVal !== undefined ? { roomNumber: roomNumberVal } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(sections.id, data.id), eq(sections.schoolId, schoolId)));
    } else {
      const [newSec] = await tx
        .insert(sections)
        .values({
          schoolId,
          classId: data.classId,
          name: data.name,
          capacity: capacityVal,
          ...(data.classTeacherId !== undefined
            ? { classTeacherId: data.classTeacherId || null }
            : {}),
          ...(roomIdUpdate !== undefined ? { roomId: roomIdUpdate } : {}),
          ...(roomNumberVal ? { roomNumber: roomNumberVal } : {}),
        })
        .returning({ id: sections.id });
      resolvedSectionId = newSec?.id;
    }

    if (resolvedSectionId) {
      await tx.insert(auditLogs).values({
        userId: actor.userId,
        userEmail: actor.email || "admin@schoolmitra.internal",
        userRole: actor.role as any,
        schoolId,
        action: "WRITE",
        tableName: "sections",
        recordId: resolvedSectionId,
        purposeId: "academic_assignments",
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        metadata: {
          classId: data.classId,
          sectionName: data.name,
          roomId: roomIdUpdate ?? null,
          roomNumber: roomNumberVal ?? null,
        },
      });

      await tx.insert(domainEvents).values({
        schoolId,
        aggregateId: resolvedSectionId,
        eventType: data.id ? "SectionUpdatedEvent" : "SectionCreatedEvent",
        payload: {
          sectionId: resolvedSectionId,
          classId: data.classId,
          name: data.name,
          roomId: roomIdUpdate ?? null,
          roomNumber: roomNumberVal ?? null,
          updatedByUserId: actor.userId,
        },
        status: "PENDING",
      });
    }

    return { sectionId: resolvedSectionId };
  });

  if (saveRes.sectionId && data.classTeacherId !== undefined) {
    const assignRes = await upsertClassTeacherAssignmentCore(actor, {
      sectionId: saveRes.sectionId,
      teacherId: data.classTeacherId || null,
      forceTransfer: data.forceTransfer,
    });
    if (!assignRes.success) {
      return assignRes;
    }
  }

  clearTeacherScopeCache();
  return { success: true };
}

export async function getSubjects(schoolId: string) {
  return await withTenant(schoolId, async (tx) => {
    return tx.query.subjects.findMany({
      where: and(eq(subjects.schoolId, schoolId), eq(subjects.isActive, true)),
      orderBy: [subjects.name],
    });
  });
}

export async function saveSubject(
  actor: AcademicsActor,
  data: {
    id?: string | undefined;
    name: string;
    code: string;
    type?: "THEORY" | "PRACTICAL" | "CO_SCHOLASTIC" | "LANGUAGE" | "ACTIVITY" | undefined;
    subjectType?: "THEORY" | "PRACTICAL" | "CO_SCHOLASTIC" | "LANGUAGE" | "ACTIVITY" | undefined;
    nameHindi?: string | null | undefined;
    maxMarks?: number | undefined;
    passingMarks?: number | undefined;
  },
) {
  assertAdmin(actor);
  const schoolId = actor.schoolId;
  const resolvedType = (data.subjectType || data.type || "THEORY") as
    | "THEORY"
    | "PRACTICAL"
    | "CO_SCHOLASTIC"
    | "LANGUAGE"
    | "ACTIVITY";

  const codeSanitized = data.code.trim().toUpperCase();
  const nameSanitized = data.name.trim();

  await withTenant(schoolId, async (tx) => {
    if (data.id) {
      await tx
        .update(subjects)
        .set({
          name: nameSanitized,
          code: codeSanitized,
          nameHindi: data.nameHindi?.trim() || null,
          subjectType: resolvedType,
          maxMarks: Number(data.maxMarks) || 100,
          passingMarks: Number(data.passingMarks) || 33,
          updatedAt: new Date(),
        })
        .where(and(eq(subjects.id, data.id), eq(subjects.schoolId, schoolId)));
    } else {
      await tx.insert(subjects).values({
        schoolId,
        name: nameSanitized,
        code: codeSanitized,
        nameHindi: data.nameHindi?.trim() || null,
        subjectType: resolvedType,
        maxMarks: Number(data.maxMarks) || 100,
        passingMarks: Number(data.passingMarks) || 33,
        isActive: true,
      });
    }
  });

  return { success: true };
}

export async function getClassSubjects(schoolId: string, classId: string) {
  return await withTenant(schoolId, async (tx) => {
    return tx.query.classSubjects.findMany({
      where: and(
        eq(classSubjects.classId, classId),
        eq(classSubjects.schoolId, schoolId),
      ),
      with: {
        subject: true,
        teacher: { columns: { id: true, email: true } },
      },
    });
  });
}

export async function saveClassSubject(
  actor: AcademicsActor,
  data: {
    id?: string | undefined;
    classId: string;
    subjectId: string;
    assignedTeacherId?: string | null | undefined;
    periodsPerWeek?: number | undefined;
    isElective?: boolean | undefined;
    overrideReason?: string | null | undefined;
  },
) {
  assertAdmin(actor);
  const schoolId = actor.schoolId;

  await withTenant(schoolId, async (tx) => {
    const [cls, subj] = await Promise.all([
      tx.query.classes.findFirst({
        where: and(eq(classes.id, data.classId), eq(classes.schoolId, schoolId)),
      }),
      tx.query.subjects.findFirst({
        where: and(eq(subjects.id, data.subjectId), eq(subjects.schoolId, schoolId)),
      }),
    ]);
    if (!cls) throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid class specified" });
    if (!subj) throw new TRPCError({ code: "BAD_REQUEST", message: "Invalid subject specified" });

    const assignedTeacherIdVal = data.assignedTeacherId || null;
    const periodsPerWeekVal = data.periodsPerWeek ?? 5;
    const isElectiveVal = data.isElective ?? false;

    if (data.id) {
      await setClassSubjectLead(
        {
          schoolId,
          classSubjectId: data.id,
          teacherId: assignedTeacherIdVal,
          periodsPerWeek: periodsPerWeekVal,
          isElective: isElectiveVal,
          overrideReason: data.overrideReason ?? null,
          recordAudit: true,
          actor,
        },
        tx,
      );
    } else {
      const [inserted] = await tx
        .insert(classSubjects)
        .values({
          schoolId,
          classId: data.classId,
          subjectId: data.subjectId,
          assignedTeacherId: null,
          periodsPerWeek: periodsPerWeekVal,
          isElective: isElectiveVal,
        })
        .returning({ id: classSubjects.id });

      if (inserted?.id && assignedTeacherIdVal) {
        await setClassSubjectLead(
          {
            schoolId,
            classSubjectId: inserted.id,
            teacherId: assignedTeacherIdVal,
            periodsPerWeek: periodsPerWeekVal,
            isElective: isElectiveVal,
            overrideReason: data.overrideReason ?? null,
            recordAudit: true,
            actor,
          },
          tx,
        );
      }
    }
  });

  clearTeacherScopeCache();
  return { success: true };
}

export async function batchUpdateClassSubjectMappings(
  actor: AcademicsActor,
  data: {
    toAdd: Array<{
      classId: string;
      subjectId: string;
      isElective?: boolean | undefined;
      periodsPerWeek?: number | undefined;
      assignedTeacherId?: string | null | undefined;
      overrideReason?: string | null | undefined;
    }>;
    toRemove: Array<{ classId: string; subjectId: string }>;
    toUpdate?:
      | Array<{
          id: string;
          isElective?: boolean | undefined;
          periodsPerWeek?: number | undefined;
          assignedTeacherId?: string | null | undefined;
          overrideReason?: string | null | undefined;
        }>
      | undefined;
  },
) {
  assertAdmin(actor);
  const schoolId = actor.schoolId;

  return await withTenant(schoolId, async (tx) => {
    for (const rem of data.toRemove) {
      await tx
        .delete(classSubjects)
        .where(
          and(
            eq(classSubjects.classId, rem.classId),
            eq(classSubjects.subjectId, rem.subjectId),
            eq(classSubjects.schoolId, schoolId),
          ),
        );
    }

    const leadUpdates: Array<{ classSubjectId: string; teacherId: string | null }> = [];

    for (const add of data.toAdd) {
      const existing = await tx.query.classSubjects.findFirst({
        where: and(
          eq(classSubjects.classId, add.classId),
          eq(classSubjects.subjectId, add.subjectId),
          eq(classSubjects.schoolId, schoolId),
        ),
      });

      if (!existing) {
        const [inserted] = await tx
          .insert(classSubjects)
          .values({
            schoolId,
            classId: add.classId,
            subjectId: add.subjectId,
            assignedTeacherId: null,
            periodsPerWeek: add.periodsPerWeek ?? 5,
            isElective: add.isElective ?? false,
          })
          .returning({ id: classSubjects.id });
        if (inserted && add.assignedTeacherId) {
          await setClassSubjectLead(
            {
              schoolId,
              classSubjectId: inserted.id,
              teacherId: add.assignedTeacherId,
              periodsPerWeek: add.periodsPerWeek ?? 5,
              isElective: add.isElective ?? false,
              overrideReason: add.overrideReason ?? null,
              recordAudit: true,
              actor,
            },
            tx,
          );
          leadUpdates.push({
            classSubjectId: inserted.id,
            teacherId: add.assignedTeacherId,
          });
        }
      }
    }

    if (data.toUpdate) {
      for (const upd of data.toUpdate) {
        if (upd.assignedTeacherId !== undefined) {
          await setClassSubjectLead(
            {
              schoolId,
              classSubjectId: upd.id,
              teacherId: upd.assignedTeacherId ?? null,
              ...(upd.periodsPerWeek !== undefined
                ? { periodsPerWeek: upd.periodsPerWeek }
                : {}),
              ...(upd.isElective !== undefined ? { isElective: upd.isElective } : {}),
              overrideReason: upd.overrideReason ?? null,
              recordAudit: true,
              actor,
            },
            tx,
          );
          leadUpdates.push({
            classSubjectId: upd.id,
            teacherId: upd.assignedTeacherId,
          });
        } else {
          await tx
            .update(classSubjects)
            .set({
              ...(upd.periodsPerWeek !== undefined
                ? { periodsPerWeek: upd.periodsPerWeek }
                : {}),
              ...(upd.isElective !== undefined ? { isElective: upd.isElective } : {}),
              updatedAt: new Date(),
            })
            .where(
              and(eq(classSubjects.id, upd.id), eq(classSubjects.schoolId, schoolId)),
            );
        }
      }
    }

    clearTeacherScopeCache();
    return { success: true, leadUpdates };
  });
}

export async function getAssignments(
  actor: AcademicsActor,
  sectionId: string,
  classSubjectId: string,
) {
  await verifyTeacherAccessToClassSubject(actor, classSubjectId, sectionId);
  return await withTenant(actor.schoolId, async (tx) => {
    return tx.query.assignments.findMany({
      where: and(
        eq(assignments.schoolId, actor.schoolId),
        eq(assignments.sectionId, sectionId),
        eq(assignments.classSubjectId, classSubjectId),
      ),
      orderBy: [assignments.dueDate],
    });
  });
}

export async function saveAssignment(
  actor: AcademicsActor,
  data: {
    id?: string | undefined;
    classSubjectId: string;
    sectionId: string;
    title: string;
    description: string;
    maxMarks?: number | undefined;
    dueDate: string;
    attachmentS3Key?: string | null | undefined;
    status: "DRAFT" | "PUBLISHED" | "CLOSED" | "GRADED";
  },
) {
  if (!["TEACHER", "SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(actor.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
  }

  await verifyTeacherAccessToClassSubject(actor, data.classSubjectId, data.sectionId);

  const piiCheck = await scanContentForPII({
    schoolId: actor.schoolId,
    actorUserId: actor.userId,
    surface: "teacher.assignment.compose",
    sourceTable: "assignments",
    sourceId: data.id || null,
    text: `${data.title}\n${data.description}`,
  });

  if (piiCheck.decision === "BLOCKED") {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: `Assignment contains statutory personal data (${piiCheck.detectedTypes.join(", ")}). You must remove this sensitive data before saving.`,
    });
  }

  const maxMarksVal = data.maxMarks ?? 100;
  const attachmentS3KeyVal = data.attachmentS3Key || null;

  await withTenant(actor.schoolId, async (tx) => {
    if (data.id) {
      await tx
        .update(assignments)
        .set({
          title: data.title,
          description: data.description,
          maxMarks: maxMarksVal,
          dueDate: new Date(data.dueDate),
          ...(attachmentS3KeyVal !== undefined
            ? { attachmentS3Key: attachmentS3KeyVal }
            : {}),
          status: data.status,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(assignments.id, data.id),
            eq(assignments.schoolId, actor.schoolId),
          ),
        );
    } else {
      await tx.insert(assignments).values({
        schoolId: actor.schoolId,
        classSubjectId: data.classSubjectId,
        sectionId: data.sectionId,
        title: data.title,
        description: data.description,
        maxMarks: maxMarksVal,
        dueDate: new Date(data.dueDate),
        ...(attachmentS3KeyVal ? { attachmentS3Key: attachmentS3KeyVal } : {}),
        status: data.status,
        createdByTeacherId: actor.userId,
      });
    }
  });

  return { success: true };
}

export async function getAssignmentSubmissions(
  actor: AcademicsActor,
  assignmentId: string,
) {
  return await withTenant(actor.schoolId, async (tx) => {
    const assignment = await tx.query.assignments.findFirst({
      where: and(
        eq(assignments.id, assignmentId),
        eq(assignments.schoolId, actor.schoolId),
      ),
    });
    if (!assignment) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Assignment not found" });
    }
    await verifyTeacherAccessToClassSubject(
      actor,
      assignment.classSubjectId,
      assignment.sectionId,
    );

    return tx.query.assignmentSubmissions.findMany({
      where: and(
        eq(assignmentSubmissions.assignmentId, assignmentId),
        eq(assignmentSubmissions.schoolId, actor.schoolId),
      ),
      with: {
        student: {
          columns: {
            id: true,
            admissionNumber: true,
          },
        },
      },
    });
  });
}

export async function gradeSubmission(
  actor: AcademicsActor,
  data: {
    submissionId: string;
    marksAwarded?: number | undefined;
    marksObtained?: number | undefined;
    remarks?: string | null | undefined;
    feedback?: string | null | undefined;
  },
  auditCtx: any,
) {
  if (!["TEACHER", "SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(actor.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
  }

  const marks = data.marksAwarded ?? data.marksObtained ?? 0;
  const remarksVal = data.remarks ?? data.feedback ?? null;

  await withTenant(actor.schoolId, async (tx) => {
    const prev = await tx.query.assignmentSubmissions.findFirst({
      where: and(
        eq(assignmentSubmissions.id, data.submissionId),
        eq(assignmentSubmissions.schoolId, actor.schoolId),
      ),
      with: { assignment: true },
    });
    if (!prev) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Submission not found" });
    }

    await verifyTeacherAccessToClassSubject(
      actor,
      prev.assignment.classSubjectId,
      prev.assignment.sectionId,
    );

    await tx
      .update(assignmentSubmissions)
      .set({
        marksAwarded: marks,
        ...(remarksVal !== undefined ? { remarks: remarksVal } : {}),
        gradedAt: new Date(),
        gradedByTeacherId: actor.userId,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(assignmentSubmissions.id, data.submissionId),
          eq(assignmentSubmissions.schoolId, actor.schoolId),
        ),
      );

    await logAuditEvent(auditCtx, {
      action: "WRITE",
      tableName: "assignment_submissions",
      recordId: data.submissionId,
      purposeId: "academic_grading",
      schoolId: actor.schoolId,
      metadata: {
        marksAwarded: marks,
        previousMarks: prev.marksAwarded,
      },
    });
  });

  return { success: true };
}

export async function submitAssignment(
  actor: AcademicsActor,
  data: {
    assignmentId: string;
    studentId: string;
    attachmentS3Key?: string | null | undefined;
    remarks?: string | null | undefined;
  },
) {
  return await withTenant(actor.schoolId, async (tx) => {
    const assignment = await tx.query.assignments.findFirst({
      where: and(
        eq(assignments.id, data.assignmentId),
        eq(assignments.schoolId, actor.schoolId),
      ),
    });
    if (!assignment) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Assignment not found" });
    }

    await tx.insert(assignmentSubmissions).values({
      schoolId: actor.schoolId,
      assignmentId: data.assignmentId,
      studentId: data.studentId,
      attachmentS3Key: data.attachmentS3Key || null,
      remarks: data.remarks || null,
    });
    return { success: true };
  });
}

export async function getLessonPlans(actor: AcademicsActor, classSubjectId: string) {
  await verifyTeacherAccessToClassSubject(actor, classSubjectId);
  return await withTenant(actor.schoolId, async (tx) => {
    return tx.query.lessonPlans.findMany({
      where: and(
        eq(lessonPlans.schoolId, actor.schoolId),
        eq(lessonPlans.classSubjectId, classSubjectId),
      ),
      orderBy: [lessonPlans.plannedDate],
    });
  });
}

export async function saveLessonPlan(
  actor: AcademicsActor,
  data: {
    id?: string | undefined;
    classSubjectId: string;
    syllabusTopicId?: string | null | undefined;
    title: string;
    chapterName: string;
    ncertReference?: string | null | undefined;
    objectives?: string | null | undefined;
    plannedDate?: string | null | undefined;
    completedDate?: string | null | undefined;
    status: "PLANNED" | "IN_PROGRESS" | "COMPLETED";
  },
) {
  if (!["TEACHER", "SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(actor.role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Access denied" });
  }

  await verifyTeacherAccessToClassSubject(actor, data.classSubjectId);

  await withTenant(actor.schoolId, async (tx) => {
    if (data.syllabusTopicId) {
      const topic = await tx.query.syllabusTopics.findFirst({
        where: and(
          eq(syllabusTopics.id, data.syllabusTopicId),
          eq(syllabusTopics.schoolId, actor.schoolId),
          eq(syllabusTopics.isActive, true),
        ),
        with: { chapter: { with: { unit: true } } },
      });
      if (!topic || topic.chapter.unit.classSubjectId !== data.classSubjectId) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Invalid syllabus topic for this class subject.",
        });
      }
    }

    const ncertReferenceVal = data.ncertReference || null;
    const objectivesVal = data.objectives || null;
    const plannedDateVal = data.plannedDate ? new Date(data.plannedDate) : null;
    const completedDateVal = data.completedDate ? new Date(data.completedDate) : null;
    const syllabusTopicIdVal = data.syllabusTopicId || null;

    if (data.id) {
      await tx
        .update(lessonPlans)
        .set({
          title: data.title,
          chapterName: data.chapterName,
          syllabusTopicId: syllabusTopicIdVal,
          ...(ncertReferenceVal !== undefined
            ? { ncertReference: ncertReferenceVal }
            : {}),
          ...(objectivesVal !== undefined ? { objectives: objectivesVal } : {}),
          ...(plannedDateVal !== undefined ? { plannedDate: plannedDateVal } : {}),
          ...(completedDateVal !== undefined ? { completedDate: completedDateVal } : {}),
          status: data.status,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(lessonPlans.id, data.id),
            eq(lessonPlans.schoolId, actor.schoolId),
          ),
        );
    } else {
      await tx.insert(lessonPlans).values({
        schoolId: actor.schoolId,
        classSubjectId: data.classSubjectId,
        syllabusTopicId: syllabusTopicIdVal,
        teacherId: actor.userId,
        title: data.title,
        chapterName: data.chapterName,
        ...(ncertReferenceVal ? { ncertReference: ncertReferenceVal } : {}),
        ...(objectivesVal ? { objectives: objectivesVal } : {}),
        ...(plannedDateVal ? { plannedDate: plannedDateVal } : {}),
        ...(completedDateVal ? { completedDate: completedDateVal } : {}),
        status: data.status,
      });
    }
  });

  return { success: true };
}
