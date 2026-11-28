import { redirect } from "next/navigation";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { db, withTenant } from "@/db";
import { academicYears, classes, privacyNotices } from "@/db/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { AdmissionsScreeningService } from "@schoolmitra/backend/lib/admissionsScreeningService";
import { getSchoolIdentitySettings } from "@/lib/schoolIdentitySettings";
import { MidYearWizardClient } from "./MidYearWizardClient";

export default async function MidYearAdmissionPage() {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const access = assertRouteAccess(ctx.role, "/admissions/mid-year/new", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const school = await requireSchool(ctx);

  const [latestPrivacyNotice, activeYear, schoolClasses, identitySettings] =
    await Promise.all([
      db.query.privacyNotices.findFirst({
        orderBy: [desc(privacyNotices.publishedAt)],
      }),
      withTenant(school.id, (tx) =>
        tx.query.academicYears.findFirst({
          where: and(
            eq(academicYears.schoolId, school.id),
            eq(academicYears.isActive, true),
          ),
        }),
      ),
      withTenant(school.id, (tx) =>
        tx.query.classes.findMany({
          where: and(
            eq(classes.schoolId, school.id),
            eq(classes.isActive, true),
            isNull(classes.deletedAt),
          ),
          orderBy: [asc(classes.sortOrder), asc(classes.displayName)],
        }),
      ),
      getSchoolIdentitySettings(school.id),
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

  const initialGrade = availableGrades[0]?.grade || "CLASS_2";
  const initialSeatSummary =
    await AdmissionsScreeningService.getIntakeGradeSectionsWithSeatCounts(
      school.id,
      initialGrade,
      activeYear?.id,
    );

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto">
      <MidYearWizardClient
        school={{
          id: school.id,
          name: school.name,
          udiseCode: school.udiseCode ?? null,
        }}
        academicYear={
          activeYear
            ? {
                id: activeYear.id,
                label: activeYear.label,
                startDate: activeYear.startDate,
                endDate: activeYear.endDate,
              }
            : null
        }
        availableGrades={availableGrades}
        initialSeatSummary={initialSeatSummary}
        privacyNoticeTitle={
          latestPrivacyNotice?.titleEn ||
          "DPDP Act 2023 Mid-Year Transfer & APAAR Consent Notice"
        }
        privacyNoticeContent={
          latestPrivacyNotice?.contentEn ||
          "Student transfer records, previous TC, UDISE+ PEN, and APAAR consent preferences are processed strictly for statutory enrollment verification under RTE Act 2009 and DPDP Act 2023."
        }
        midYearRequiresTcVerification={
          identitySettings.midYearRequiresTcVerification
        }
        viewerRole={ctx.role}
      />
    </div>
  );
}
