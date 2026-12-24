"use server";

import { serverTrpcQuery } from "@/lib/serverApiClient";

export type DayOfWeek =
  | "MONDAY"
  | "TUESDAY"
  | "WEDNESDAY"
  | "THURSDAY"
  | "FRIDAY"
  | "SATURDAY";

export interface StudentTimetablePeriod {
  id: string;
  dayOfWeek: DayOfWeek;
  periodNumber: number;
  startTime: string;
  endTime: string;
  periodType: string;
  subjectId: string | null;
  subjectName: string;
  subjectCode: string | null;
  teacherId: string | null;
  teacherName: string | null;
  roomNumber: string | null;
  isSubstituted: boolean;
  substituteTeacherName?: string | null;
  originalTeacherName?: string | null;
}

export interface StudentTimetableData {
  success: boolean;
  student: {
    studentId: string;
    studentName: string;
    className: string;
    sectionName: string;
    academicYearLabel: string;
  };
  periods: StudentTimetablePeriod[];
  todayDayOfWeek: DayOfWeek | "SUNDAY";
  todayDateFormatted: string;
  error?: string;
}

export async function getStudentTimetableAction(
  studentIdParam?: string,
): Promise<StudentTimetableData> {
  try {
    return await serverTrpcQuery<StudentTimetableData>("student.getTimetable", {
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
      periods: [],
      todayDayOfWeek: "SUNDAY",
      todayDateFormatted: new Date().toISOString().split("T")[0]!,
      error: err?.message || "Failed to load timetable",
    };
  }
}
