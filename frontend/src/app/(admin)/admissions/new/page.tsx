import { AdmissionsWizard } from "./AdmissionsWizard";
import { db, withTenant } from "@/db";
import { privacyNotices, classes, academicYears } from "@/db/schema";
import { desc, eq, asc, and, isNull } from "drizzle-orm";
import { CONSENT_PURPOSES } from "@schoolmitra/dpdp";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { AdmissionsScreeningService } from "@schoolmitra/backend/lib/admissionsScreeningService";
import { redirect } from "next/navigation";

export default async function NewAdmissionPage() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const access = assertRouteAccess(ctx.role, "/admissions", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const school = await requireSchool(ctx);
  const schoolId = school.id;

  const [latestPrivacyNotice, activeYear, schoolClasses] = await Promise.all([
    db.query.privacyNotices.findFirst({
      orderBy: [desc(privacyNotices.publishedAt)],
    }),
    withTenant(schoolId, (tx) =>
      tx.query.academicYears.findFirst({
        where: and(
          eq(academicYears.schoolId, schoolId),
          eq(academicYears.isActive, true),
        ),
      }),
    ),
    withTenant(schoolId, async (tx) =>
      tx.query.classes.findMany({
        where: and(
          eq(classes.schoolId, schoolId),
          eq(classes.isActive, true),
          isNull(classes.deletedAt),
        ),
        orderBy: [asc(classes.sortOrder), asc(classes.displayName)],
      }),
    ),
  ]);

  const seenGrades = new Set<string>();
  const availableGrades: Array<{ grade: string; displayName: string }> = [];
  for (const c of schoolClasses) {
    if (seenGrades.has(c.gradeLevel)) continue;
    seenGrades.add(c.gradeLevel);
    availableGrades.push({
      grade: c.gradeLevel,
      displayName: c.displayName,
    });
  }

  const initialGrade = availableGrades[0]?.grade || "CLASS_1";
  const initialSeatSummary =
    await AdmissionsScreeningService.getIntakeGradeSectionsWithSeatCounts(
      schoolId,
      initialGrade,
      activeYear?.id,
    );

  return (
    <div className="max-w-4xl mx-auto p-6">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-gray-900 dark:text-white">
          New Admission
        </h1>
        <p className="text-gray-500 mt-1">
          Complete the 5-step intake wizard to register and prepare an applicant for enrollment.
        </p>
      </div>

      <AdmissionsWizard
        privacyNoticeVersion={latestPrivacyNotice?.version || "1.0"}
        consentPurposes={CONSENT_PURPOSES as any}
        availableGrades={availableGrades}
        academicYearId={activeYear?.id}
        initialSeatSummary={initialSeatSummary}
        schoolName={school.name}
        schoolUdiseCode={(school as any).udiseCode ?? null}
      />
    </div>
  );
}
