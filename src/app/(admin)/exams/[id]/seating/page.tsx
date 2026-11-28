export const dynamic = "force-dynamic";

import React from "react";
import { notFound, redirect } from "next/navigation";
import { db } from "@/db";
import {
  exams,
  examSchedules,
  examRoomAllocations,
  examSeatings,
  users,
  userRoles,
  roles,
} from "@/db/schema";
import { and, asc, eq, inArray, isNull } from "drizzle-orm";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { requireExamPermission } from "@/lib/examPermissions";
import { withTenant } from "@/lib/tenant";
import { proposeAllocation } from "@/lib/examSeatingEngine";
import {
  SeatingPlannerClient,
  type SeatingPlannerScheduleItem,
  type InvigilatorOption,
} from "./SeatingPlannerClient";

const ALLOWED_ROLES = [
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "EXAM_COORDINATOR",
] as const;

export default async function ExamSeatingPlannerPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { scheduleId?: string };
}) {
  const ctx = await requireAuth(ALLOWED_ROLES);
  requireExamPermission(ctx, "exam.seating.view");
  const school = await requireSchool(ctx);

  const examData = await withTenant(school.id, async (tx) => {
    const exam = await tx.query.exams.findFirst({
      where: and(
        eq(exams.id, params.id),
        eq(exams.schoolId, school.id),
        isNull(exams.deletedAt),
      ),
    });
    if (!exam) return null;

    const schedules = await tx.query.examSchedules.findMany({
      where: and(
        eq(examSchedules.examId, exam.id),
        eq(examSchedules.schoolId, school.id),
      ),
      with: { subject: true, class: true },
      orderBy: [asc(examSchedules.examDate), asc(examSchedules.startTime)],
    });

    const currentAllocs = await tx.query.examRoomAllocations.findMany({
      where: and(
        eq(examRoomAllocations.schoolId, school.id),
        eq(examRoomAllocations.examId, exam.id),
        eq(examRoomAllocations.isCurrent, true),
      ),
    });

    const cwsnSeats = await tx.query.examSeatings.findMany({
      where: and(
        eq(examSeatings.schoolId, school.id),
        eq(examSeatings.examId, exam.id),
        eq(examSeatings.isCurrent, true),
        eq(examSeatings.requiresGroundFloor, true),
      ),
      columns: { scheduleId: true },
    });

    const staffUsers = await tx.query.users.findMany({
      where: and(eq(users.schoolId, school.id), eq(users.isActive, true)),
      columns: { id: true, email: true },
      orderBy: [asc(users.email)],
      limit: 200,
    });

    return { exam, schedules, currentAllocs, cwsnSeats, staffUsers };
  });

  if (!examData) {
    notFound();
  }

  const allocsBySchedule = new Map<
    string,
    typeof examData.currentAllocs
  >();
  for (const a of examData.currentAllocs) {
    const list = allocsBySchedule.get(a.scheduleId) ?? [];
    list.push(a);
    allocsBySchedule.set(a.scheduleId, list);
  }

  const cwsnBySchedule = new Map<string, number>();
  for (const cs of examData.cwsnSeats) {
    cwsnBySchedule.set(cs.scheduleId, (cwsnBySchedule.get(cs.scheduleId) ?? 0) + 1);
  }

  const scheduleItems: SeatingPlannerScheduleItem[] = examData.schedules.map(
    (s) => {
      const allocs = allocsBySchedule.get(s.id) ?? [];
      const currentStatus =
        allocs.length === 0
          ? "NONE"
          : allocs.some((a) => a.status === "PUBLISHED")
            ? "PUBLISHED"
            : "DRAFT";
      return {
        id: s.id,
        examDate: s.examDate,
        startTime: s.startTime,
        durationMinutes: s.durationMinutes,
        subjectName: s.subject?.name || "Subject",
        classId: s.classId,
        className: s.class?.displayName || "Class",
        currentStatus,
        currentVersion: allocs[0]?.version ?? 0,
        allocatedSeatsCount: allocs.reduce((sum, a) => sum + a.seatsAllocated, 0),
        allocatedRoomsCount: allocs.length,
        cwsnAccommodatedCount: cwsnBySchedule.get(s.id) ?? 0,
      };
    },
  );

  const selectedScheduleId =
    (searchParams.scheduleId &&
      scheduleItems.some((s) => s.id === searchParams.scheduleId) &&
      searchParams.scheduleId) ||
    scheduleItems[0]?.id ||
    null;

  const initialProposal = selectedScheduleId
    ? await proposeAllocation({
        schoolId: school.id,
        examId: examData.exam.id,
        scheduleId: selectedScheduleId,
      })
    : null;

  const invigilatorOptions: InvigilatorOption[] = examData.staffUsers.map(
    (u) => ({
      userId: u.id,
      label: u.email,
    }),
  );

  return (
    <div className="max-w-7xl mx-auto p-6">
      <SeatingPlannerClient
        examId={examData.exam.id}
        examName={examData.exam.name}
        schedules={scheduleItems}
        selectedScheduleId={selectedScheduleId}
        initialProposal={initialProposal}
        invigilatorOptions={invigilatorOptions}
      />
    </div>
  );
}
