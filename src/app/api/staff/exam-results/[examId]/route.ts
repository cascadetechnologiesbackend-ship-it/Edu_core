import { NextResponse } from "next/server";
import { db } from "@/db";
import { exams, markEntries, students, subjects } from "@/db/schema";
import { eq, and, inArray } from "drizzle-orm";
import { auth } from "@/lib/auth";
import { assertTeacherTeaches } from "@/lib/examPermissions";
import { decryptData } from "@/lib/encryption";

const STAFF_ROLES = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL", "TEACHER"] as const;

export async function GET(
  req: Request,
  { params }: { params: { examId: string } },
) {
  try {
    const session = await auth();
    if (!session?.user?.id || !session.user.role) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const forwarded = req.headers.get("x-forwarded-for");
    const rawIp = forwarded ? forwarded.split(",")[0]?.trim() : req.headers.get("x-real-ip");
    const clientIp = !rawIp || rawIp === "127.0.0.1" || rawIp === "::1" ? "0.0.0.0" : rawIp;
    const clientUa = req.headers.get("user-agent") || "StaffAPI";

    const role = session.user.role;
    if (!STAFF_ROLES.includes(role as any)) {
      const { persistSecurityAuditEvent } = await import("@/lib/auditLogger");
      await persistSecurityAuditEvent({
        event: "UNAUTHORIZED_API_ACCESS",
        action: "READ",
        tableName: "api",
        recordId: `/api/staff/exam-results/${params.examId}`,
        purposeId: "rbac_security_enforcement",
        userId: session.user.id,
        userEmail: session.user.email,
        userRole: role,
        schoolId: (session.user as any).schoolId,
        ipAddress: clientIp,
        userAgent: clientUa,
        metadata: { reason: "ROLE_DENIED", examId: params.examId },
      });
      return NextResponse.json(
        { error: "Forbidden: role lacks staff examination access" },
        { status: 403 },
      );
    }

    const { searchParams } = new URL(req.url);
    const classId = searchParams.get("classId") ?? undefined;
    const subjectId = searchParams.get("subjectId") ?? undefined;

    const userSchoolId = (session.user as any).schoolId;
    const isSuperAdmin = role === "SUPER_ADMIN";

    // SEC-API-003: Require valid tenant school context for non-super-admin requests
    if (!isSuperAdmin && (!userSchoolId || typeof userSchoolId !== "string")) {
      return NextResponse.json(
        { error: "Forbidden: tenant school scope required for staff examination access" },
        { status: 403 },
      );
    }

    // 1. Fetch exam record scoped strictly by authorized tenant
    const examConditions = [eq(exams.id, params.examId)];
    if (!isSuperAdmin) {
      examConditions.push(eq(exams.schoolId, userSchoolId));
    }

    const exam = await db.query.exams.findFirst({
      where: and(...examConditions),
    });

    // Uniform 404 if not found in authorized school (zero cross-tenant disclosure)
    if (!exam) {
      // Check if foreign exam exists to record security audit violation
      if (!isSuperAdmin && userSchoolId) {
        try {
          const foreignExam = await db.query.exams.findFirst({
            where: eq(exams.id, params.examId),
          });
          if (foreignExam && foreignExam.schoolId !== userSchoolId) {
            const { persistSecurityAuditEvent } = await import("@/lib/auditLogger");
            await persistSecurityAuditEvent({
              event: "CROSS_TENANT_EXAM_RESULTS_ACCESS_ATTEMPT",
              action: "READ",
              tableName: "exams",
              recordId: params.examId,
              purposeId: "cross_tenant_violation",
              userId: session.user.id,
              userEmail: session.user.email || "staff@schoolmitra.internal",
              userRole: role,
              schoolId: userSchoolId,
              ipAddress: clientIp,
              userAgent: clientUa,
              metadata: {
                attemptedExamId: params.examId,
                attemptedSchoolId: foreignExam.schoolId,
                actorSchoolId: userSchoolId,
              },
            });
          }
        } catch {}
      }

      return NextResponse.json(
        { error: "Exam not found" },
        { status: 404 },
      );
    }

    const effectiveSchoolId = exam.schoolId;

    // 2. Teacher-specific subject assignment boundary
    if (role === "TEACHER") {
      const isAssigned = await assertTeacherTeaches({
        teacherId: session.user.id,
        schoolId: effectiveSchoolId,
        role: "TEACHER",
        classId,
        subjectId,
      });

      if (!isAssigned) {
        // Persist audit record of out-of-scope access attempt inside withTenant
        const { persistSecurityAuditEvent } = await import("@/lib/auditLogger");
        await persistSecurityAuditEvent({
          event: "TEACHER_UNASSIGNED_EXAM_QUERY",
          action: "READ",
          tableName: "mark_entries",
          recordId: params.examId,
          purposeId: "rbac_security_enforcement",
          userId: session.user.id,
          userEmail: session.user.email || "teacher@schoolmitra.internal",
          userRole: "TEACHER",
          schoolId: effectiveSchoolId,
          ipAddress: clientIp,
          userAgent: clientUa,
          metadata: {
            examId: params.examId,
            classId: classId ?? null,
            subjectId: subjectId ?? null,
          },
        });

        return NextResponse.json(
          { error: "Forbidden: teacher is not assigned to this class/subject in this school" },
          { status: 403 },
        );
      }
    }

    // 3. Query marks scoped strictly to exam and authorized school
    const marksConditions = [
      eq(markEntries.examId, params.examId),
      eq(markEntries.schoolId, effectiveSchoolId),
    ];
    if (subjectId) {
      marksConditions.push(eq(markEntries.subjectId, subjectId));
    }

    const marks = await db.query.markEntries.findMany({
      where: and(...marksConditions),
      limit: 500,
    });

    const studentIds = Array.from(new Set(marks.map((m) => m.studentId)));
    const subjectIds = Array.from(new Set(marks.map((m) => m.subjectId)));

    // Scope referenced students and subjects strictly to effectiveSchoolId
    const [studentsList, subjectsList] = await Promise.all([
      studentIds.length > 0
        ? db.query.students.findMany({
            where: and(
              inArray(students.id, studentIds),
              eq(students.schoolId, effectiveSchoolId),
            ),
          })
        : [],
      subjectIds.length > 0
        ? db.query.subjects.findMany({
            where: and(
              inArray(subjects.id, subjectIds),
              eq(subjects.schoolId, effectiveSchoolId),
            ),
          })
        : [],
    ]);

    const studentMap = new Map(studentsList.map((s) => [s.id, s]));
    const subjectMap = new Map(subjectsList.map((s) => [s.id, s]));

    // Decrypt and format
    const results = marks.map((m) => {
      const st = studentMap.get(m.studentId);
      const sub = subjectMap.get(m.subjectId);

      let studentName = "Student";
      if (st) {
        try {
          const first = decryptData(st.firstNameEncrypted);
          const last = st.lastNameEncrypted ? decryptData(st.lastNameEncrypted) : "";
          studentName = `${first} ${last}`.trim();
        } catch {
          studentName = "Student";
        }
      }

      return {
        id: m.id,
        studentId: m.studentId,
        studentName,
        admissionNumber: st?.admissionNumber ?? "—",
        subjectId: m.subjectId,
        subjectName: sub?.name ?? "—",
        marksObtained: m.marksObtained,
        maxMarks: m.maxMarks,
        isAbsent: m.isAbsent,
        isMedicalExempt: m.isMedicalExempt,
      };
    });

    return NextResponse.json({
      success: true,
      exam: {
        id: exam.id,
        name: exam.name,
        startDate: exam.startDate,
        endDate: exam.endDate,
        isLocked: exam.isLocked,
      },
      count: results.length,
      results,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Unknown error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
