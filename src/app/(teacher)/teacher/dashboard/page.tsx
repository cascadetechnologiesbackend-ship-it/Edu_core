export const dynamic = "force-dynamic";

import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { db, withTenant } from "@/db";
import { staff, sections, subjects, classSubjects, sectionSubjectTeachers } from "@/db/schema";
import { eq, and, or, inArray } from "drizzle-orm";
import { decryptData } from "@/lib/encryption";
import { assembleTeacherSnapshot } from "@/lib/teacherEventEngine/snapshotAssembler";
import { deriveTeacherFeed } from "@/lib/teacherEventEngine/deriveTeacherFeed";
import { syncTeacherFeedCards } from "@/lib/teacherEventEngine/feedPersistence";
import { resolveTeacherScope } from "@/lib/teacherEventEngine/scopeResolver";
import { TeacherFeedContainer } from "@/components/teacher/TeacherFeedContainer";
import { formatFullName } from "@/lib/utils";

export const metadata = {
  title: "Educator Feed | SchoolMitra ERP",
  description: "High-intent event-driven operating feed for daily roll calls, grading, and timetable.",
};

export default async function TeacherDashboardPage({
  searchParams,
}: {
  searchParams?: { locale?: string; previewTeacherId?: string };
}) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
    "TEACHER",
  ] as const);
  const school = await requireSchool(ctx);
  const schoolId = school.id;
  const locale = searchParams?.locale || "en";
  const now = new Date();

  const isPreviewRole =
    ctx.role === "SCHOOL_ADMIN" ||
    ctx.role === "SUPER_ADMIN" ||
    ctx.role === "PRINCIPAL";
  const requestedPreviewTeacherId = isPreviewRole
    ? searchParams?.previewTeacherId?.trim() || undefined
    : undefined;

  // Execute snapshot assembly, feed derivation, and profile query inside tenant boundary
  const {
    initialCards,
    teacherProfile,
    daySummary,
    dayCompleteSummary,
    isWorkingDay,
    isRestDay,
    calendarEventTitle,
    isSetupMissing,
    missingAllocationsSummary,
    isDayComplete,
    resolvedPreviewTeacherId,
  } = await withTenant(
    schoolId,
    async (tx) => {
      let targetUserId = ctx.userId;
      if (requestedPreviewTeacherId) {
        const previewStaff = await tx.query.staff.findFirst({
          where: and(
            eq(staff.userId, requestedPreviewTeacherId),
            eq(staff.schoolId, schoolId)
          ),
          columns: { userId: true },
        });
        if (previewStaff?.userId) {
          targetUserId = previewStaff.userId;
        }
      }

      // 1. Resolve Scope & Snapshot
      const scope = await resolveTeacherScope(targetUserId, { tx, schoolId });
      const snapshot = await assembleTeacherSnapshot(schoolId, targetUserId, now, tx);

      // 2. Derive Cards & Persist
      const cards = deriveTeacherFeed(targetUserId, now, snapshot);
      await syncTeacherFeedCards(schoolId, targetUserId, cards, tx);

      // 3. Resolve Teacher Identity & Teaching Allocations
      const staffMember = await tx.query.staff.findFirst({
        where: and(eq(staff.userId, targetUserId), eq(staff.schoolId, schoolId)),
      });

      let teacherName = "Educator";
      if (staffMember) {
        try {
          teacherName = formatFullName(
            decryptData(staffMember.firstNameEncrypted),
            decryptData(staffMember.lastNameEncrypted),
            "Educator"
          );
        } catch {
          teacherName = "Educator";
        }
      }

      // Section names & class names
      const sectionRows =
        scope.allSectionIds.length > 0
          ? await tx.query.sections.findMany({
              where: and(eq(sections.schoolId, schoolId), inArray(sections.id, scope.allSectionIds)),
              with: { class: true },
            })
          : [];

      const sectionNames = sectionRows.map((s) => `${s.class?.displayName || ""}-${s.name}`);

      // Subjects taught
      const subjectIds = Array.from(new Set(scope.teachingSections.map((ts) => ts.subjectId)));
      const subjectRows =
        subjectIds.length > 0
          ? await tx.query.subjects.findMany({
              where: and(eq(subjects.schoolId, schoolId), inArray(subjects.id, subjectIds)),
            })
          : [];
      const subjectNames = subjectRows.map((s) => s.name);

      const isClassTeacher = scope.classTeacherSections.length > 0;
      const classTeacherSection = sectionRows.find((s) =>
        scope.classTeacherSections.includes(s.id)
      );
      const classTeacherSectionName = classTeacherSection
        ? `${classTeacherSection.class?.displayName || ""}-${classTeacherSection.name}`
        : undefined;

      // 4. Day Summary & Honest Day Complete calculation (S19-F03)
      const isWorkingDay = snapshot.isWorkingDay;
      const isRestDay = snapshot.isRestDay ?? !isWorkingDay;
      const calendarEventTitle = snapshot.calendarEventTitle;
      const isSetupMissing = snapshot.isSetupMissing ?? false;
      const missingAllocationsSummary = snapshot.missingAllocationsSummary ?? [];

      const totalSections = snapshot.attendanceSections?.length || 0;
      const markedSections = snapshot.attendanceSections?.filter((s) => s.isMarked).length || 0;
      const totalStudents = snapshot.attendanceSections?.reduce(
        (sum, s) => sum + s.totalStudents,
        0
      ) || 0;

      // Only an instructional working day with all sections accounted for can be Day Complete
      const isDayComplete =
        isWorkingDay && totalSections > 0 && markedSections === totalSections;

      let daySummaryText = "";
      if (isWorkingDay && totalSections > 0 && markedSections < totalSections) {
        daySummaryText =
          locale === "hi"
            ? `${totalSections} में से ${markedSections} कक्षाओं की उपस्थिति दर्ज`
            : `Attendance marked for ${markedSections} of ${totalSections} sections`;
      }

      let dayCompleteText = "";
      if (isDayComplete) {
        dayCompleteText =
          locale === "hi"
            ? `सभी ${totalSections} कक्षाएं पूर्ण। ${totalStudents} विद्यार्थी दर्ज।`
            : `All ${totalSections} sections marked. ${totalStudents} students accounted for.`;
      }

      return {
        initialCards: cards,
        teacherProfile: {
          teacherName,
          schoolName: school.name,
          sectionsTaught: sectionNames,
          subjectsTaught: subjectNames,
          isClassTeacher,
          classTeacherSectionName,
        },
        daySummary: daySummaryText,
        dayCompleteSummary: dayCompleteText,
        isWorkingDay,
        isRestDay,
        calendarEventTitle,
        isSetupMissing,
        missingAllocationsSummary,
        isDayComplete,
        resolvedPreviewTeacherId:
          targetUserId !== ctx.userId ? targetUserId : undefined,
      };
    }
  );

  const previewContext = isPreviewRole
    ? {
        isPreviewMode: true,
        viewerRole: ctx.role,
        returnHref: ctx.role === "PRINCIPAL" ? "/principal/dashboard" : "/dashboard",
        previewTeacherId: resolvedPreviewTeacherId,
      }
    : undefined;

  return (
    <TeacherFeedContainer
      initialCards={initialCards}
      teacherName={teacherProfile.teacherName}
      schoolName={teacherProfile.schoolName}
      sectionsTaught={teacherProfile.sectionsTaught}
      subjectsTaught={teacherProfile.subjectsTaught}
      isClassTeacher={teacherProfile.isClassTeacher}
      classTeacherSectionName={teacherProfile.classTeacherSectionName}
      locale={locale}
      now={now}
      daySummary={daySummary}
      dayCompleteSummary={dayCompleteSummary}
      isWorkingDay={isWorkingDay}
      isRestDay={isRestDay}
      calendarEventTitle={calendarEventTitle}
      isSetupMissing={isSetupMissing}
      missingAllocationsSummary={missingAllocationsSummary}
      isDayComplete={isDayComplete}
      previewContext={previewContext}
      isDemo={Boolean((school as any).isDemo)}
      tenantScope={{ schoolId, userId: ctx.userId, role: ctx.role }}
    />
  );
}
