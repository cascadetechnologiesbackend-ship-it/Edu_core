"use server";

import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export type AttendanceStatus =
  | "PRESENT"
  | "ABSENT"
  | "LATE"
  | "HALF_DAY"
  | "LEAVE"
  | "HOLIDAY";

export interface WorkbenchStudent {
  studentId: string;
  rollNumber: string | null;
  firstName: string;
  lastName: string;
  admissionNumber: string;
  status: AttendanceStatus;
  remarks: string;
  isPreApprovedLeave: boolean;
  leaveReason?: string | undefined;
  attendanceRecordId?: string | null | undefined;
}

export interface WorkbenchRosterData {
  sectionId: string;
  sectionName: string;
  className: string;
  dateStr: string;
  academicYearId: string;
  isAlreadyMarked: boolean;
  students: WorkbenchStudent[];
  counts: {
    total: number;
    present: number;
    absent: number;
    late: number;
    halfDay: number;
    leave: number;
  };
}

export interface SaveAttendanceInput {
  sectionId: string;
  dateStr: string;
  periodId?: string | null | undefined;
  reason?: string | undefined;
  records: Array<{
    studentId: string;
    status: AttendanceStatus;
    remarks?: string | undefined;
  }>;
}

export interface SaveAttendanceResult {
  success: boolean;
  sectionName: string;
  className: string;
  dateStr: string;
  totalStudents: number;
  summaryToast: string;
  counts: {
    present: number;
    absent: number;
    late: number;
    halfDay: number;
    leave: number;
  };
}

export async function getTeacherAssignedSections() {
  return await serverTrpcQuery<
    Array<{
      id: string;
      name: string;
      className: string;
      displayName: string;
      isClassTeacher: boolean;
    }>
  >("teacher.getAssignedSections");
}

export async function getTeacherAttendanceRoster(
  sectionId: string,
  dateStr: string,
): Promise<WorkbenchRosterData> {
  return await serverTrpcQuery<WorkbenchRosterData>(
    "teacher.getAttendanceRoster",
    { sectionId, dateStr },
  );
}

export async function saveTeacherAttendanceRoster(
  input: SaveAttendanceInput,
): Promise<SaveAttendanceResult> {
  return await serverTrpcMutation<SaveAttendanceResult>(
    "teacher.saveAttendanceRoster",
    input,
  );
}
