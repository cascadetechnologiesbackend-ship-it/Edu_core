export const dynamic = "force-dynamic";

import React from "react";
import { notFound } from "next/navigation";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { requireExamPermission } from "@/lib/examPermissions";
import { verifyScheduleOwnership } from "@/lib/examIsolation";
import { getSeatingGrid, SeatingError } from "@/lib/examSeatingEngine";
import { SeatingGridView } from "@/components/exams/SeatingGridView";

const ALLOWED_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "EXAM_COORDINATOR",
] as const;

export default async function PrintableSeatingGridPage({
  params,
  searchParams,
}: {
  params: { id: string; scheduleId: string };
  searchParams: { mode?: string };
}) {
  const ctx = await requireAuth(ALLOWED_ROLES);
  requireExamPermission(ctx, "exam.seating.view");
  const school = await requireSchool(ctx);

  const schedCheck = await verifyScheduleOwnership(
    school.id,
    params.scheduleId,
    ctx,
    "PrintableSeatingGridPage",
  );
  if (!schedCheck.success) {
    notFound();
  }

  const mode =
    searchParams.mode === "NOTICE_BOARD" ? "NOTICE_BOARD" : "INVIGILATOR";

  let grid;
  try {
    grid = await getSeatingGrid({
      schoolId: school.id,
      scheduleId: params.scheduleId,
      mode,
    });
  } catch (err) {
    if (err instanceof SeatingError && err.code === "SCHEDULE_NOT_FOUND") {
      notFound();
    }
    throw err;
  }

  return (
    <div className="max-w-7xl mx-auto p-6">
      <SeatingGridView
        grid={grid}
        basePathForModeSwitch={`/exams/${params.id}/seating/grid/${params.scheduleId}`}
        backHref={`/exams/${params.id}/seating?scheduleId=${params.scheduleId}`}
        backLabel="Back to Seating Planner"
        allowNoticeBoardToggle={true}
      />
    </div>
  );
}
