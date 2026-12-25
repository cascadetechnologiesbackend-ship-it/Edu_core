import { db, withTenant } from "@schoolmitra/database";
import {
  academicYears,
  classTeacherAssignments,
  classSubjects,
  sectionSubjectTeachers,
  sections,
  schools,
  timetablePeriods,
  auditLogs,
  domainEvents,
} from "@schoolmitra/database/schema";
import { eq, and, isNull } from "drizzle-orm";
import { clearTeacherScopeCache } from "@/lib/teacherEventEngine/scopeResolver";
import { invalidateTeachingStaffCache } from "./teachingStaffService";
import { getClientRequestContext } from "@/lib/requestContext";

export interface UpsertClassTeacherParams {
  sectionId: string;
  teacherId?: string | null | undefined;
  role?: "PRIMARY" | "DEPUTY" | undefined;
  effectiveFrom?: string | undefined;
  notes?: string | undefined;
  forceTransfer?: boolean | undefined;
  checkSectionConflict?: boolean | undefined;
}

export interface ClassTeacherConflictInfo {
  type?: "teacher_already_assigned" | "section_has_teacher" | undefined;
  teacherId: string;
  existingTeacherId?: string | undefined;
  existingSectionId: string;
  existingSectionName: string;
  existingClassName: string;
  message: string;
}

export interface UpsertClassTeacherResult {
  success: boolean;
  conflict?: ClassTeacherConflictInfo | undefined;
  assignmentId?: string | undefined;
  unchanged?: boolean | undefined;
  timetableNotice?: boolean | undefined;
  error?: string | undefined;
}

export interface ClassTeacherActor {
  userId: string;
  schoolId: string;
  role: string;
  email: string;
}

async function resolveActiveAcademicYearId(schoolId: string): Promise<string | null> {
  return await withTenant(schoolId, async (tx) => {
    const active = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.schoolId, schoolId),
        eq(academicYears.isActive, true),
      ),
    });
    if (active?.id) return active.id;
    const latest = await tx.query.academicYears.findFirst({
      where: eq(academicYears.schoolId, schoolId),
      orderBy: (t, { desc }) => [desc(t.startDate)],
    });
    return latest?.id ?? null;
  });
}

async function isMultiSectionAllowed(schoolId: string): Promise<boolean> {
  try {
    return await withTenant(schoolId, async (tx) => {
      if (typeof (tx.query as any)?.schools?.findFirst !== "function") {
        return false;
      }
      const schoolRow = await tx.query.schools.findFirst({
        where: eq(schools.id, schoolId),
        columns: { featureFlags: true },
      });
      return Boolean(
        (schoolRow?.featureFlags as any)?.allowMultiSectionClassTeacher === true,
      );
    });
  } catch {
    return false;
  }
}

export async function checkClassTeacherConflictCore(
  schoolId: string,
  teacherId: string,
  sectionId: string,
  role: "PRIMARY" | "DEPUTY" = "PRIMARY",
): Promise<ClassTeacherConflictInfo | null> {
  if (role === "DEPUTY") {
    return null;
  }

  const allowMultiSection = await isMultiSectionAllowed(schoolId);
  if (allowMultiSection) {
    return null;
  }

  const sec = await withTenant(schoolId, async (tx) =>
    tx.query.sections.findFirst({
      where: and(eq(sections.id, sectionId), eq(sections.schoolId, schoolId)),
      with: { class: true },
    }),
  );

  if (!sec) return null;

  const academicYearId =
    sec.class?.academicYearId || (await resolveActiveAcademicYearId(schoolId));
  if (!academicYearId) return null;

  const existing = await withTenant(schoolId, async (tx) =>
    tx.query.classTeacherAssignments.findFirst({
      where: and(
        eq(classTeacherAssignments.schoolId, schoolId),
        eq(classTeacherAssignments.academicYearId, academicYearId),
        eq(classTeacherAssignments.teacherId, teacherId),
        eq(classTeacherAssignments.isActive, true),
        eq(classTeacherAssignments.role, "PRIMARY"),
      ),
      with: {
        section: {
          with: { class: true },
        },
      },
    }),
  );

  if (existing && existing.sectionId !== sectionId) {
    const className = existing.section?.class?.displayName || "Grade";
    const sectionName = existing.section?.name || "";
    return {
      type: "teacher_already_assigned",
      teacherId,
      existingSectionId: existing.sectionId,
      existingSectionName: sectionName,
      existingClassName: className,
      message: `Teacher is already assigned as Class Teacher of ${className} Section ${sectionName} for this academic year.`,
    };
  }

  return null;
}

export async function upsertClassTeacherAssignmentCore(
  actor: ClassTeacherActor,
  params: UpsertClassTeacherParams & { auditPurposeId?: string; source?: string },
): Promise<UpsertClassTeacherResult> {
  const schoolId = actor.schoolId;
  const targetRole: "PRIMARY" | "DEPUTY" =
    params.role === "DEPUTY" ? "DEPUTY" : "PRIMARY";
  const effectiveFromDate =
    params.effectiveFrom || new Date().toISOString().split("T")[0]!;

  const sec = await withTenant(schoolId, async (tx) =>
    tx.query.sections.findFirst({
      where: and(eq(sections.id, params.sectionId), eq(sections.schoolId, schoolId)),
      with: { class: true },
    }),
  );

  if (!sec) {
    return { success: false, error: "Section not found or access denied." };
  }

  const academicYearId =
    sec.class?.academicYearId || (await resolveActiveAcademicYearId(schoolId));
  if (!academicYearId) {
    return {
      success: false,
      error: "No active academic year found for section.",
    };
  }

  const allowMultiSection = await isMultiSectionAllowed(schoolId);

  if (params.teacherId && targetRole === "PRIMARY" && !params.forceTransfer) {
    const conflict = await checkClassTeacherConflictCore(
      schoolId,
      params.teacherId,
      params.sectionId,
      targetRole,
    );
    if (conflict) {
      return {
        success: false,
        conflict,
        error: conflict.message,
      };
    }

    if (params.checkSectionConflict) {
      const sectionConflict = await withTenant(schoolId, async (tx) =>
        tx.query.classTeacherAssignments.findFirst({
          where: and(
            eq(classTeacherAssignments.schoolId, schoolId),
            eq(classTeacherAssignments.academicYearId, academicYearId),
            eq(classTeacherAssignments.sectionId, params.sectionId),
            eq(classTeacherAssignments.isActive, true),
            eq(classTeacherAssignments.role, "PRIMARY"),
          ),
        }),
      );
      if (sectionConflict && sectionConflict.teacherId !== params.teacherId) {
        return {
          success: false,
          conflict: {
            type: "section_has_teacher",
            teacherId: params.teacherId,
            existingTeacherId: sectionConflict.teacherId,
            existingSectionId: params.sectionId,
            existingSectionName: sec.name || "",
            existingClassName: sec.class?.displayName || "",
            message:
              "This section already has an active class teacher. Replacing will close the previous assignment. Confirm?",
          },
          error:
            "This section already has an active class teacher. Replacing will close the previous assignment. Confirm?",
        };
      }
    }
  }

  let priorActiveTeacherId: string | null = null;
  const reqCtx = getClientRequestContext();

  let result: UpsertClassTeacherResult;
  try {
    result = await withTenant(schoolId, async (tx) => {
    if (typeof (tx as any).select === "function") {
      try {
        await (tx as any)
          .select({ id: sections.id })
          .from(sections)
          .where(
            and(
              eq(sections.id, params.sectionId),
              eq(sections.schoolId, schoolId),
            ),
          )
          .for("update");
      } catch {
        // Mock transaction objects in unit tests may not implement .for("update")
      }
    }

    if (targetRole === "PRIMARY") {
      if (params.teacherId && params.forceTransfer && !allowMultiSection) {
        const prior = await tx.query.classTeacherAssignments.findFirst({
          where: and(
            eq(classTeacherAssignments.schoolId, schoolId),
            eq(classTeacherAssignments.academicYearId, academicYearId),
            eq(classTeacherAssignments.teacherId, params.teacherId),
            eq(classTeacherAssignments.isActive, true),
            eq(classTeacherAssignments.role, "PRIMARY"),
          ),
        });

        if (prior && prior.sectionId !== params.sectionId) {
          await tx
            .update(classTeacherAssignments)
            .set({
              isActive: false,
              effectiveTo: effectiveFromDate,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(classTeacherAssignments.id, prior.id),
                eq(classTeacherAssignments.schoolId, schoolId),
              ),
            );

          await tx
            .update(sections)
            .set({
              classTeacherId: null,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(sections.id, prior.sectionId),
                eq(sections.schoolId, schoolId),
              ),
            );
        }
      }

      const currentActive = await tx.query.classTeacherAssignments.findFirst({
        where: and(
          eq(classTeacherAssignments.schoolId, schoolId),
          eq(classTeacherAssignments.academicYearId, academicYearId),
          eq(classTeacherAssignments.sectionId, params.sectionId),
          eq(classTeacherAssignments.isActive, true),
          eq(classTeacherAssignments.role, "PRIMARY"),
        ),
      });
      if (currentActive?.teacherId) {
        priorActiveTeacherId = currentActive.teacherId;
      }

      let assignmentId: string | undefined;

      if (currentActive) {
        if (!params.teacherId) {
          await tx
            .update(classTeacherAssignments)
            .set({
              isActive: false,
              effectiveTo: effectiveFromDate,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(classTeacherAssignments.id, currentActive.id),
                eq(classTeacherAssignments.schoolId, schoolId),
              ),
            );

          await tx
            .update(sections)
            .set({
              classTeacherId: null,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(sections.id, params.sectionId),
                eq(sections.schoolId, schoolId),
              ),
            );
        } else if (
          currentActive.teacherId === params.teacherId &&
          currentActive.effectiveFrom === effectiveFromDate &&
          (params.notes === undefined || params.notes === currentActive.notes)
        ) {
          return {
            success: true,
            assignmentId: currentActive.id,
            unchanged: true,
          };
        } else if (
          currentActive.teacherId === params.teacherId &&
          currentActive.effectiveFrom === effectiveFromDate &&
          params.notes !== undefined
        ) {
          await tx
            .update(classTeacherAssignments)
            .set({
              notes: params.notes ?? currentActive.notes,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(classTeacherAssignments.id, currentActive.id),
                eq(classTeacherAssignments.schoolId, schoolId),
              ),
            );

          await tx
            .update(sections)
            .set({
              classTeacherId: params.teacherId,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(sections.id, params.sectionId),
                eq(sections.schoolId, schoolId),
              ),
            );

          assignmentId = currentActive.id;
        } else {
          await tx
            .update(classTeacherAssignments)
            .set({
              isActive: false,
              effectiveTo: effectiveFromDate,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(classTeacherAssignments.id, currentActive.id),
                eq(classTeacherAssignments.schoolId, schoolId),
              ),
            );
        }
      }

      if (params.teacherId && !assignmentId) {
        const [newRow] = await tx
          .insert(classTeacherAssignments)
          .values({
            schoolId,
            academicYearId,
            sectionId: params.sectionId,
            teacherId: params.teacherId,
            role: "PRIMARY",
            isActive: true,
            effectiveFrom: effectiveFromDate,
            effectiveTo: null,
            notes: params.notes || null,
          })
          .returning({ id: classTeacherAssignments.id });

        await tx
          .update(sections)
          .set({
            classTeacherId: params.teacherId,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(sections.id, params.sectionId),
              eq(sections.schoolId, schoolId),
            ),
          );

        assignmentId = newRow?.id;
      }

      await tx.insert(auditLogs).values({
        userId: actor.userId,
        userEmail: actor.email || "[audit-system]",
        userRole: actor.role as any,
        schoolId,
        action: "WRITE",
        tableName: "class_teacher_assignments",
        recordId: params.sectionId,
        purposeId: params.auditPurposeId || "academic_assignments",
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        metadata: {
          sectionId: params.sectionId,
          teacherId: params.teacherId ?? null,
          priorTeacherId: priorActiveTeacherId,
          role: "PRIMARY",
          forceTransfer: Boolean(params.forceTransfer),
          effectiveFrom: effectiveFromDate,
          source: params.source || "academics",
        },
      });

      await tx.insert(domainEvents).values({
        schoolId,
        aggregateId: params.sectionId,
        eventType: "TeacherReassignedEvent",
        payload: {
          assignmentType: "CLASS_TEACHER",
          sectionId: params.sectionId,
          role: "PRIMARY",
          previousTeacherId: priorActiveTeacherId,
          newTeacherId: params.teacherId ?? null,
          effectiveFrom: effectiveFromDate,
          forceTransfer: Boolean(params.forceTransfer),
          reassignedByUserId: actor.userId,
        },
        status: "PENDING",
      });

      let timetableNotice = false;
      if (priorActiveTeacherId && priorActiveTeacherId !== params.teacherId) {
        try {
          if (typeof (tx.query as any)?.timetablePeriods?.findFirst === "function") {
            const existingPeriod = await tx.query.timetablePeriods.findFirst({
              where: and(
                eq(timetablePeriods.schoolId, schoolId),
                eq(timetablePeriods.sectionId, params.sectionId),
                eq(timetablePeriods.teacherId, priorActiveTeacherId),
                eq(timetablePeriods.isActive, true),
              ),
              columns: { id: true },
            });
            timetableNotice = Boolean(existingPeriod?.id);
          }
        } catch {
          timetableNotice = false;
        }
      }

      return { success: true, assignmentId, timetableNotice };
    } else {
      let assignmentId: string | undefined;

      if (!params.teacherId) {
        await tx
          .update(classTeacherAssignments)
          .set({
            isActive: false,
            effectiveTo: effectiveFromDate,
            updatedAt: new Date(),
          })
          .where(
            and(
              eq(classTeacherAssignments.schoolId, schoolId),
              eq(classTeacherAssignments.academicYearId, academicYearId),
              eq(classTeacherAssignments.sectionId, params.sectionId),
              eq(classTeacherAssignments.role, "DEPUTY"),
              eq(classTeacherAssignments.isActive, true),
            ),
          );
      } else {
        const existingDeputy = await tx.query.classTeacherAssignments.findFirst({
          where: and(
            eq(classTeacherAssignments.schoolId, schoolId),
            eq(classTeacherAssignments.academicYearId, academicYearId),
            eq(classTeacherAssignments.sectionId, params.sectionId),
            eq(classTeacherAssignments.teacherId, params.teacherId),
            eq(classTeacherAssignments.role, "DEPUTY"),
            eq(classTeacherAssignments.isActive, true),
          ),
        });

        if (existingDeputy) {
          await tx
            .update(classTeacherAssignments)
            .set({
              notes: params.notes ?? existingDeputy.notes,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(classTeacherAssignments.id, existingDeputy.id),
                eq(classTeacherAssignments.schoolId, schoolId),
              ),
            );
          assignmentId = existingDeputy.id;
        } else {
          const [newRow] = await tx
            .insert(classTeacherAssignments)
            .values({
              schoolId,
              academicYearId,
              sectionId: params.sectionId,
              teacherId: params.teacherId,
              role: "DEPUTY",
              isActive: true,
              effectiveFrom: effectiveFromDate,
              effectiveTo: null,
              notes: params.notes || null,
            })
            .returning({ id: classTeacherAssignments.id });
          assignmentId = newRow?.id;
        }
      }

      await tx.insert(auditLogs).values({
        userId: actor.userId,
        userEmail: actor.email || "[audit-system]",
        userRole: actor.role as any,
        schoolId,
        action: "WRITE",
        tableName: "class_teacher_assignments",
        recordId: params.sectionId,
        purposeId: params.auditPurposeId || "academic_assignments",
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        metadata: {
          sectionId: params.sectionId,
          teacherId: params.teacherId ?? null,
          role: "DEPUTY",
          effectiveFrom: effectiveFromDate,
          source: params.source || "academics",
        },
      });

      await tx.insert(domainEvents).values({
        schoolId,
        aggregateId: params.sectionId,
        eventType: "TeacherReassignedEvent",
        payload: {
          assignmentType: "CLASS_TEACHER",
          sectionId: params.sectionId,
          role: "DEPUTY",
          previousTeacherId: null,
          newTeacherId: params.teacherId ?? null,
          effectiveFrom: effectiveFromDate,
          reassignedByUserId: actor.userId,
        },
        status: "PENDING",
      });

      return { success: true, assignmentId };
    }
  });
  } catch (err: any) {
    const pgCode = err?.code || err?.cause?.code;
    if (pgCode === "23505") {
      return {
        success: false,
        conflict: {
          type: params.teacherId ? "teacher_already_assigned" : "section_has_teacher",
          teacherId: params.teacherId || "",
          existingSectionId: params.sectionId,
          existingSectionName: sec.name || "",
          existingClassName: sec.class?.displayName || "",
          message:
            "This assignment conflicts with an existing active class teacher record. Please refresh and confirm transfer.",
        },
        error:
          "This assignment conflicts with an existing active class teacher record. Please refresh and confirm transfer.",
      };
    }
    throw err;
  }

  if (!(result as any).unchanged) {
    try {
      await invalidateTeachingStaffCache(schoolId);
      if (priorActiveTeacherId && priorActiveTeacherId !== params.teacherId) {
        clearTeacherScopeCache(priorActiveTeacherId);
      }
      if (params.teacherId) {
        clearTeacherScopeCache(params.teacherId);
      }
      clearTeacherScopeCache();
    } catch {}
  }

  return result;
}

export interface SetClassSubjectLeadParams {
  schoolId: string;
  classSubjectId: string;
  teacherId: string | null;
  periodsPerWeek?: number;
  isElective?: boolean;
  overrideReason?: string | null;
  recordAudit?: boolean;
  actor?: {
    userId: string;
    email?: string;
    role: string;
  };
}

export interface SetClassSubjectLeadResult {
  success: boolean;
  oldTeacherId?: string | null;
  newTeacherId?: string | null;
  classId?: string;
  error?: string;
}

export async function setClassSubjectLead(
  params: SetClassSubjectLeadParams,
  outerTx?: any,
): Promise<SetClassSubjectLeadResult> {
  const { schoolId, classSubjectId, teacherId } = params;
  const effectiveFromDate = new Date().toISOString().split("T")[0]!;

  const runLogic = async (tx: any) => {
    const cs = await tx.query.classSubjects.findFirst({
      where: and(
        eq(classSubjects.id, classSubjectId),
        eq(classSubjects.schoolId, schoolId),
      ),
      with: { subject: true },
    });

    if (!cs) {
      return {
        success: false,
        error: "Class-subject not found or access denied.",
      };
    }

    const oldTeacherId = cs.assignedTeacherId || null;

    const activeYearRow = await tx.query.academicYears.findFirst({
      where: and(
        eq(academicYears.isActive, true),
        eq(academicYears.schoolId, schoolId),
      ),
    });

    if (!activeYearRow) {
      return { success: false, error: "No active academic year found." };
    }

    await tx
      .update(classSubjects)
      .set({
        assignedTeacherId: teacherId,
        ...(params.periodsPerWeek !== undefined
          ? { periodsPerWeek: params.periodsPerWeek }
          : {}),
        ...(params.isElective !== undefined
          ? { isElective: params.isElective }
          : {}),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(classSubjects.id, classSubjectId),
          eq(classSubjects.schoolId, schoolId),
        ),
      );

    const classSections =
      typeof tx.query?.sections?.findMany === "function"
        ? await tx.query.sections.findMany({
            where: and(
              eq(sections.classId, cs.classId),
              eq(sections.schoolId, schoolId),
              eq(sections.isActive, true),
            ),
          })
        : [];

    if (teacherId) {
      for (const sec of classSections) {
        const existing = await tx.query.sectionSubjectTeachers.findFirst({
          where: and(
            eq(sectionSubjectTeachers.classSubjectId, classSubjectId),
            eq(sectionSubjectTeachers.sectionId, sec.id),
            eq(sectionSubjectTeachers.isActive, true),
            eq(sectionSubjectTeachers.isPrimary, true),
            isNull(sectionSubjectTeachers.effectiveTo),
          ),
        });

        if (existing && oldTeacherId && existing.teacherId === oldTeacherId) {
          await tx
            .update(sectionSubjectTeachers)
            .set({
              isActive: false,
              effectiveTo: effectiveFromDate,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(sectionSubjectTeachers.id, existing.id),
                eq(sectionSubjectTeachers.schoolId, schoolId),
              ),
            );
        }

        if (!existing || (oldTeacherId && existing.teacherId === oldTeacherId)) {
          await tx.insert(sectionSubjectTeachers).values({
            schoolId,
            academicYearId: activeYearRow.id,
            classSubjectId,
            sectionId: sec.id,
            teacherId,
            isPrimary: true,
            periodsPerWeek: params.periodsPerWeek ?? cs.periodsPerWeek ?? 5,
            effectiveFrom: effectiveFromDate,
            effectiveTo: null,
            isActive: true,
          });
        }
      }
    } else if (oldTeacherId) {
      for (const sec of classSections) {
        const existing = await tx.query.sectionSubjectTeachers.findFirst({
          where: and(
            eq(sectionSubjectTeachers.classSubjectId, classSubjectId),
            eq(sectionSubjectTeachers.sectionId, sec.id),
            eq(sectionSubjectTeachers.isActive, true),
            eq(sectionSubjectTeachers.isPrimary, true),
            isNull(sectionSubjectTeachers.effectiveTo),
          ),
        });

        if (existing && existing.teacherId === oldTeacherId) {
          await tx
            .update(sectionSubjectTeachers)
            .set({
              isActive: false,
              effectiveTo: effectiveFromDate,
              updatedAt: new Date(),
            })
            .where(
              and(
                eq(sectionSubjectTeachers.id, existing.id),
                eq(sectionSubjectTeachers.schoolId, schoolId),
              ),
            );
        }
      }
    }

    if (params.recordAudit || params.overrideReason?.trim()) {
      const reqCtx = getClientRequestContext();
      await tx.insert(auditLogs).values({
        userId: params.actor?.userId || "00000000-0000-0000-0000-000000000000",
        userEmail: params.actor?.email || "[audit-system]",
        userRole: (params.actor?.role || "SCHOOL_ADMIN") as any,
        schoolId,
        action: "WRITE",
        tableName: "class_subjects",
        recordId: classSubjectId,
        purposeId: params.overrideReason?.trim()
          ? "qualification_override"
          : "academic_assignments",
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
        metadata: {
          classSubjectId,
          classId: cs.classId,
          subjectId: cs.subjectId,
          oldTeacherId,
          newTeacherId: teacherId,
          overrideReason: params.overrideReason?.trim() || null,
        },
      });

      await tx.insert(domainEvents).values({
        schoolId,
        aggregateId: classSubjectId,
        eventType: "TeacherReassignedEvent",
        payload: {
          assignmentType: "SUBJECT_LEAD",
          classSubjectId,
          classId: cs.classId,
          subjectId: cs.subjectId,
          previousTeacherId: oldTeacherId,
          newTeacherId: teacherId,
          overrideReason: params.overrideReason?.trim() || null,
          reassignedByUserId: params.actor?.userId || null,
        },
        status: "PENDING",
      });
    }

    return {
      success: true,
      oldTeacherId,
      newTeacherId: teacherId,
      classId: cs.classId,
    };
  };

  const res = outerTx
    ? await runLogic(outerTx)
    : await withTenant(schoolId, runLogic);

  if (!res.success) {
    return res;
  }

  try {
    await invalidateTeachingStaffCache(schoolId);
    if (res.oldTeacherId && res.oldTeacherId !== teacherId) {
      clearTeacherScopeCache(res.oldTeacherId);
    }
    if (teacherId) {
      clearTeacherScopeCache(teacherId);
    }
    clearTeacherScopeCache();
  } catch {}

  return res;
}
