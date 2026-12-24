import { trpcMutation } from "@/lib/apiClient";

export async function generateInvoicesForStudent(studentId: string) {
  try {
    return await trpcMutation<{ success: boolean; message: string }>(
      "students.fees.generateInvoices",
      { studentId },
    );
  } catch (error: any) {
    return {
      success: false,
      message: error?.message || "An error occurred",
    };
  }
}
