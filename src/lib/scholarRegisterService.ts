import {
  scholarRegisterEntries,
  students,
  studentFamilyMembers,
  studentClassHistory,
  classes,
} from "@schoolmitra/database/schema";
import { and, eq, asc } from "drizzle-orm";
import { encryptData, decryptData } from "@/lib/encryption";
import { getNextSequenceValue } from "@/lib/sequenceGenerator";
import { sql } from "drizzle-orm";

function formatIsoDateOnly(val: Date | string | null | undefined): string {
  if (!val) return new Date().toISOString().slice(0, 10);
  if (val instanceof Date) {
    return Number.isNaN(val.getTime())
      ? new Date().toISOString().slice(0, 10)
      : val.toISOString().slice(0, 10);
  }
  const str = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(str)) return str.slice(0, 10);
  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime())
    ? new Date().toISOString().slice(0, 10)
    : parsed.toISOString().slice(0, 10);
}

function safeDecrypt(val: string | null | undefined): string {
  if (!val) return "";
  try {
    return decryptData(val) ?? "";
  } catch {
    return "";
  }
}

/**
 * Idempotently ensures a 23-field statutory Scholar Register entry exists for a student.
 * Called on exit initiation (supports legacy students admitted prior to WP6 without requiring
 * a PII-decrypting SQL backfill migration).
 */
export async function ensureScholarRegisterEntry(
  schoolId: string,
  studentId: string,
  tx: any,
): Promise<string> {
  await tx.execute(
    sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`,
  );

  const existing = await tx.query.scholarRegisterEntries.findFirst({
    where: and(
      eq(scholarRegisterEntries.schoolId, schoolId),
      eq(scholarRegisterEntries.studentId, studentId),
    ),
    columns: { id: true },
  });

  if (existing) {
    return existing.id;
  }

  const student = await tx.query.students.findFirst({
    where: and(eq(students.id, studentId), eq(students.schoolId, schoolId)),
  });

  if (!student) {
    throw new Error(`Student ${studentId} not found in school ${schoolId}`);
  }

  const familyMembers = await tx.query.studentFamilyMembers.findMany({
    where: and(
      eq(studentFamilyMembers.studentId, studentId),
      eq(studentFamilyMembers.schoolId, schoolId),
    ),
  });

  const father = familyMembers.find((m: any) => m.relation === "FATHER");
  const mother = familyMembers.find((m: any) => m.relation === "MOTHER");

  const classHistory = await tx.query.studentClassHistory.findMany({
    where: and(
      eq(studentClassHistory.studentId, studentId),
      eq(studentClassHistory.schoolId, schoolId),
    ),
    orderBy: [asc(studentClassHistory.createdAt)],
  });

  const classIds = Array.from(
    new Set(
      [
        student.currentClassId,
        ...classHistory.map((h: any) => h.classId),
      ].filter((id): id is string => Boolean(id)),
    ),
  );

  const classMap = new Map<string, string>();
  if (classIds.length > 0) {
    const classRows = await tx.query.classes.findMany({
      where: eq(classes.schoolId, schoolId),
      columns: { id: true, displayName: true, gradeLevel: true },
    });
    for (const c of classRows) {
      classMap.set(c.id, c.displayName || c.gradeLevel || "UNKNOWN");
    }
  }

  const firstHistory = classHistory[0];
  const lastHistory = classHistory[classHistory.length - 1];
  const classAtAdmission = firstHistory
    ? classMap.get(firstHistory.classId) || "UNKNOWN"
    : student.currentClassId
      ? classMap.get(student.currentClassId) || "UNKNOWN"
      : "UNKNOWN";
  const lastClassAttended = lastHistory
    ? classMap.get(lastHistory.classId) || classAtAdmission
    : student.currentClassId
      ? classMap.get(student.currentClassId) || classAtAdmission
      : classAtAdmission;

  const fullName = [
    safeDecrypt(student.firstNameEncrypted),
    safeDecrypt(student.middleNameEncrypted),
    safeDecrypt(student.lastNameEncrypted),
  ]
    .filter(Boolean)
    .join(" ")
    .trim();

  const admissionDateIso = formatIsoDateOnly(student.admissionDate);
  const admissionYear = Number(admissionDateIso.slice(0, 4)) || new Date().getFullYear();
  const serialNumber = await getNextSequenceValue(
    schoolId,
    `scholar_reg:${admissionYear}`,
    tx,
  );

  const classesAttended = classHistory.map((h: any) => ({
    academicYearId: h.academicYearId,
    classId: h.classId,
    className: classMap.get(h.classId) || "UNKNOWN",
    promotionStatus: h.promotionStatus ?? null,
  }));

  const [created] = await tx
    .insert(scholarRegisterEntries)
    .values({
      schoolId,
      studentId,
      serialNumber,
      admissionDate: admissionDateIso,
      classAtAdmission,
      nameEncrypted: encryptData(fullName || "Student"),
      fatherNameEncrypted: father?.nameEncrypted ?? null,
      motherNameEncrypted: mother?.nameEncrypted ?? null,
      dateOfBirth: formatIsoDateOnly(student.dateOfBirth),
      gender: student.gender,
      category: student.category,
      religion: student.religion ?? null,
      motherTongue: student.motherTongue ?? null,
      nationality: student.nationality || "Indian",
      penNumber: student.penNumber ?? null,
      aadhaarLast4: student.aadhaarLast4 ?? null,
      udiseSocialCategory: student.udiseEnrolledUnder ?? student.category ?? null,
      classesAttended,
      promotedToClass: null,
      lastClassAttended,
    })
    .returning({ id: scholarRegisterEntries.id });

  if (!created) {
    throw new Error("Failed to create scholar register entry");
  }

  return created.id;
}

/**
 * Updates exit-specific fields on the student's Scholar Register entry upon TC issuance.
 */
export async function updateScholarRegisterOnExit(
  schoolId: string,
  studentId: string,
  exitFields: {
    leavingDate: string;
    leavingReason: string;
    leavingClass: string;
    promotedToClass?: string | null;
    leavingRemarks?: string | null;
    conductRemarks?: string | null;
  },
  tx: any,
): Promise<void> {
  await tx.execute(
    sql`SELECT set_config('app.current_school_id', ${schoolId}, true)`,
  );

  await tx
    .update(scholarRegisterEntries)
    .set({
      leavingDate: exitFields.leavingDate,
      leavingReason: exitFields.leavingReason,
      leavingClass: exitFields.leavingClass,
      lastClassAttended: exitFields.leavingClass,
      ...(exitFields.promotedToClass !== undefined
        ? { promotedToClass: exitFields.promotedToClass }
        : {}),
      ...(exitFields.leavingRemarks !== undefined
        ? { leavingRemarks: exitFields.leavingRemarks }
        : {}),
      ...(exitFields.conductRemarks !== undefined
        ? { conductRemarks: exitFields.conductRemarks }
        : {}),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(scholarRegisterEntries.schoolId, schoolId),
        eq(scholarRegisterEntries.studentId, studentId),
      ),
    );
}
