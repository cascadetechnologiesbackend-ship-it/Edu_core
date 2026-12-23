"use server";

import { serverTrpcQuery } from "@/lib/serverApiClient";

export interface StudentDatesheetItem {
  id: string;
  examId: string;
  examName: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string | null;
  examDate: string;
  startTime: string;
  durationMinutes: number;
  roomNumber: string | null;
  maxMarks: number;
  passingMarks: number;
}

export interface StudentAdmitCardBanner {
  examId: string;
  examName: string;
  status: "AVAILABLE" | "HELD" | "FEE_BLOCKED" | "NOT_RELEASED";
  holdReason: string | null;
  dueAmount: number;
  softFeeWarning: boolean;
  instructions: string | null;
  examCentre: string | null;
  reportingTime: string | null;
  hasPublishedSeating?: boolean;
  seatSummary?: string | null;
  pdfDownloadUrl?: string;
}

export interface StudentSubjectMark {
  subjectId: string;
  subjectName: string;
  subjectCode: string | null;
  marksObtained: number | null;
  maxMarks: number;
  practicalMarks: number | null;
  practicalMaxMarks: number | null;
  grade: string | null;
  remarks: string | null;
  isAbsent: boolean;
}

export interface StudentExamResultItem {
  examId: string;
  examName: string;
  startDate: string | null;
  endDate: string | null;
  isLocked: boolean;
  lockStatusLabel: string;
  marks: StudentSubjectMark[];
  totalMarksObtained: number | null;
  totalMaxMarks: number | null;
  percentage: number | null;
  reportCard: {
    id: string;
    overallGrade: string | null;
    rank: number | null;
    attendancePercent: number | null;
    teacherRemarks: string | null;
    principalRemarks: string | null;
    pdfS3Key: string | null;
    generatedAt: string | null;
  } | null;
}

export interface StudentMarksData {
  success: boolean;
  student: {
    studentId: string;
    studentName: string;
    className: string;
    sectionName: string;
    academicYearLabel: string;
  };
  datesheet: StudentDatesheetItem[];
  admitCards: StudentAdmitCardBanner[];
  results: StudentExamResultItem[];
  error?: string;
}

export async function getStudentMarksAction(
  studentIdParam?: string,
): Promise<StudentMarksData> {
  try {
    return await serverTrpcQuery<StudentMarksData>("student.getMarks", {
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
      datesheet: [],
      admitCards: [],
      results: [],
      error: err?.message || "Failed to load examination records",
    };
  }
}
