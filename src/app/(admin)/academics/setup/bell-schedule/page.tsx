import { Metadata } from "next";
import { getCachedSession as auth } from "@/lib/serverAuth";
import { redirect } from "next/navigation";
import { db, withTenant } from "@/db";
import { classes, schools } from "@/db/schema";
import { and, asc, eq, isNull } from "drizzle-orm";
import { getActiveAcademicYear } from "../../actions/auth-helper";
import { getBellScheduleWithMeta } from "../../actions/timetable.actions";
import BellScheduleClient from "./BellScheduleClient";

export const metadata: Metadata = {
  title: "Bell Schedule Studio",
  description: "Configure class-wise weekday and Saturday half-day bell schedules.",
};

export default async function BellSchedulePage({
  searchParams,
}: {
  searchParams?: Promise<{ classId?: string; dayPattern?: string }> | { classId?: string; dayPattern?: string };
}) {
  const session = await auth();
  if (!session?.user?.id || !session?.user?.schoolId) {
    redirect("/login");
  }

  const resolvedParams = searchParams ? await Promise.resolve(searchParams) : {};
  const role = session.user.role;
  const isAdmin = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(role);

  const [schoolRow, activeYear] = await Promise.all([
    db.query.schools.findFirst({
      where: eq(schools.id, session.user.schoolId),
      columns: { board: true },
    }),
    getActiveAcademicYear(session.user.schoolId).catch(() => null),
  ]);

  const classList = activeYear
    ? await withTenant(session.user.schoolId, async (tx) =>
        tx.query.classes.findMany({
          where: and(
            eq(classes.schoolId, session.user.schoolId),
            eq(classes.academicYearId, activeYear.id),
            eq(classes.isActive, true),
            isNull(classes.deletedAt),
          ),
          columns: {
            id: true,
            gradeLevel: true,
            displayName: true,
            sortOrder: true,
          },
          orderBy: [asc(classes.sortOrder)],
        }),
      )
    : [];

  const initialClassId =
    resolvedParams.classId && classList.some((c) => c.id === resolvedParams.classId)
      ? resolvedParams.classId
      : null;
  const initialDayPattern: "WEEKDAY" | "SATURDAY" =
    resolvedParams.dayPattern === "SATURDAY" ? "SATURDAY" : "WEEKDAY";

  const initialMeta = await getBellScheduleWithMeta({
    classId: initialClassId,
    dayPattern: initialDayPattern,
  }).catch(() => ({ periods: [], source: "SCHOOL_DEFAULT" as const }));

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      <BellScheduleClient
        initialPeriods={initialMeta.periods as any}
        initialSource={initialMeta.source}
        initialClassId={initialClassId}
        initialDayPattern={initialDayPattern}
        classes={classList}
        schoolBoard={schoolRow?.board || "CBSE"}
        isAdmin={isAdmin}
      />
    </div>
  );
}
