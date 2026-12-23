import { trpcMutation, trpcQuery } from "@/lib/apiClient";

export async function getAssignedSections() {
  return await trpcQuery<any[]>("attendance.getAssignedSections");
}

export async function getSectionStudents(sectionId: string, dateStr: string) {
  return await trpcQuery<any[]>("attendance.getSectionStudents", {
    sectionId,
    date: dateStr,
  });
}

export async function markSectionAttendance(
  sectionId: string,
  dateStr: string,
  records: Array<{
    studentId: string;
    status: "PRESENT" | "ABSENT" | "LATE" | "HALF_DAY" | "LEAVE" | "HOLIDAY";
    remarks?: string;
  }>,
) {
  return await trpcMutation<{ success: true }>(
    "attendance.markSectionAttendance",
    {
      sectionId,
      date: dateStr,
      records,
    },
  );
}
