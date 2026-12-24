"use server";

import { serverTrpcQuery } from "@/lib/serverApiClient";

export type AttendanceStatus =
  | "PRESENT"
  | "ABSENT"
  | "LATE"
  | "HALF_DAY"
  | "LEAVE"
  | "HOLIDAY";

export interface StudentAttendanceDayRecord {
  id: string;
  date: string;
  status: AttendanceStatus;
  remarks: string | null;
}

export interface StudentAttendanceStats {
  totalDaysMarked: number;
  presentDays: number;
  lateDays: number;
  halfDays: number;
  absentDays: number;
  leaveDays: number;
  attendancePercentage: number | null;
}

export interface StudentLeaveRequestItem {
  id: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  reason: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "CANCELLED_BY_PARENT";
  decisionNote: string | null;
  decidedAt: string | null;
  createdAt: string;
}

export interface StudentAttendanceData {
  success: boolean;
  student: {
    studentId: string;
    studentName: string;
    className: string;
    sectionName: string;
    academicYearLabel: string;
  };
  stats: StudentAttendanceStats;
  records: StudentAttendanceDayRecord[];
  leaveRequests: StudentLeaveRequestItem[];
  error?: string;
}

export async function getStudentAttendanceAction(
  studentIdParam?: string,
): Promise<StudentAttendanceData> {
  try {
    return await serverTrpcQuery<StudentAttendanceData>("student.getAttendance", {
      studentId: studentIdParam ?? null,
    });
  } catch (err: any) {
    return {
      success: false,
      student: {
        studentId: "",
        studentName: "",
        className: "",
        sectionName: "",
        academicYearLabel: "",
      },
      stats: {
        totalDaysMarked: 0,
        presentDays: 0,
        lateDays: 0,
        halfDays: 0,
        absentDays: 0,
        leaveDays: 0,
        attendancePercentage: null,
      },
      records: [],
      leaveRequests: [],
      error: err?.message || "Failed to load student attendance records",
    };
  }
}
