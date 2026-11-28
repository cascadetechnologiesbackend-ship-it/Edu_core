import { redirect } from "next/navigation";
import { and, asc, desc, eq } from "drizzle-orm";
import { withTenant } from "@/db";
import {
  academicYears,
  boardRegistrations,
  classes,
  students,
} from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { decryptData } from "@/lib/encryption";
import LocRegistrationClient from "./LocRegistrationClient";

export const dynamic = "force-dynamic";

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) || "";
  } catch {
    return "";
  }
}

export default async function LocRegistrationPage() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "EXAM_COORDINATOR",
  ] as const);
  const access = assertRouteAccess(ctx.role, "/exams/registration", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const school = await requireSchool(ctx);
  const data = await withTenant(school.id, async (tx) => {
    const [years, classRows, regs, stuRows] = await Promise.all([
      tx.query.academicYears.findMany({
        where: eq(academicYears.schoolId, school.id),
        orderBy: [desc(academicYears.startDate)],
        columns: { id: true, label: true, isActive: true },
      }),
      tx.query.classes.findMany({
        where: and(eq(classes.schoolId, school.id), eq(classes.isActive, true)),
        orderBy: [asc(classes.sortOrder)],
        columns: { id: true, displayName: true },
      }),
      tx.query.boardRegistrations.findMany({
        where: eq(boardRegistrations.schoolId, school.id),
        orderBy: [desc(boardRegistrations.updatedAt)],
      }),
      tx.query.students.findMany({
        where: eq(students.schoolId, school.id),
        columns: {
          id: true,
          admissionNumber: true,
          firstNameEncrypted: true,
          lastNameEncrypted: true,
        },
      }),
    ]);

    const stuMap = new Map(
      stuRows.map((s) => [
        s.id,
        {
          admissionNumber: s.admissionNumber,
          name: `${safeDecrypt(s.firstNameEncrypted)} ${safeDecrypt(s.lastNameEncrypted)}`.trim() || "Student",
        },
      ]),
    );

    return {
      academicYears: years,
      classes: classRows,
      registrations: regs.map((r) => {
        const st = stuMap.get(r.studentId);
        return {
          id: r.id,
          studentName: st?.name || "Student",
          admissionNumber: st?.admissionNumber || "—",
          board: r.board,
          registrationType: r.registrationType,
          status: r.status,
          penNumberSnapshot: r.penNumberSnapshot,
          apaarReportingStatus: r.apaarReportingStatus,
          attendancePercentage: r.attendancePercentage,
          attendanceGatePassed: r.attendanceGatePassed,
          boardRollNumber: r.boardRollNumber,
          feeVoucherId: r.feeVoucherId,
        };
      }),
    };
  });

  return <LocRegistrationClient {...data} />;
}
