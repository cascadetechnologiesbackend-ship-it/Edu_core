import { trpcMutation } from "@/lib/apiClient";

export async function markStaffAttendanceAction(input: {
  dateStr: string;
  records: {
    staffId: string;
    status: "PRESENT" | "ABSENT" | "HALF_DAY" | "ON_LEAVE";
  }[];
}) {
  try {
    return await trpcMutation<{ success: boolean; message: string }>(
      "attendance.markStaffAttendance",
      input,
    );
  } catch (err: any) {
    return {
      success: false,
      message: err?.message || "Failed to save staff attendance.",
    };
  }
}
