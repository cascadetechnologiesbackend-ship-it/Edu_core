"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface MyDayPeriodItem {
  periodNumber: number;
  name: string;
  startTime: string;
  endTime: string;
  periodType: string;
  isFree: boolean;
  classId?: string | undefined;
  className?: string | undefined;
  sectionId?: string | undefined;
  sectionName?: string | undefined;
  subjectId?: string | undefined;
  subjectName?: string | undefined;
  classSubjectId?: string | undefined;
  roomNumber?: string | undefined;
  isNow: boolean;
  isPast: boolean;
  isAttendanceMarked?: boolean | undefined;
  substitution?:
    | {
        type: "INCOMING_COVER" | "OUTGOING_COVER";
        partnerTeacherName: string;
        status: string;
      }
    | undefined;
  lessonPlan?:
    | {
        id: string;
        title: string;
        chapterName: string;
        status: "PLANNED" | "IN_PROGRESS" | "COMPLETED";
        objectives?: string | null;
        homework?: string | null;
        syllabusTopicId?: string | null;
      }
    | undefined;
}

export interface TeacherSectionSummary {
  id: string;
  name: string;
  className: string;
  classId: string;
  roomNumber: string | null;
  capacity: number;
  isClassTeacher: boolean;
  studentCount: number;
}

export interface StudentRosterRow {
  studentId: string;
  name: string;
  admissionNumber: string;
  rollNumber: string | null;
  attendanceRate30d: number;
  attendanceStatusChip: "EXCELLENT" | "AVERAGE" | "AT_RISK";
  feeStatus: "PAID" | "DUE" | "OVERDUE";
  latestSubmission?:
    | {
        assignmentTitle: string;
        status: "GRADED" | "SUBMITTED" | "LATE" | "MISSING";
        marksAwarded: number | null;
        maxMarks: number;
      }
    | undefined;
}

export interface Student360Data {
  studentId: string;
  name: string;
  admissionNumber: string;
  rollNumber: string | null;
  className: string;
  sectionName: string;
  accessLevel?: "FULL_HOMEROOM" | "RESTRICTED_SUBJECT" | undefined;
  feeStatus?: "PAID" | "DUE" | "OVERDUE" | null | undefined;
  attendanceCalendar: Array<{
    date: string;
    status: "PRESENT" | "ABSENT" | "LATE" | "HALF_DAY" | "LEAVE";
  }>;
  attendanceSummary: {
    totalDays: number;
    presentDays: number;
    attendancePercent: number;
  };
  assignmentHistory: Array<{
    assignmentId: string;
    title: string;
    dueDate: string;
    marksAwarded: number | null;
    maxMarks: number;
    isLate: boolean;
    remarks: string | null;
  }>;
  examMarksHistory: Array<{
    examName: string;
    subjectName: string;
    marksObtained: number | null;
    isAbsent: boolean;
  }>;
  homeroomRemarks?:
    | {
        remarks: string;
        conductGrade: string | null;
        signedOffAt: string | null;
      }
    | undefined;
}

export interface TeacherMyDayTimelineResult {
  date: string;
  dayOfWeek: string;
  dayType: "INSTRUCTIONAL" | "REST_DAY" | "SETUP_MISSING";
  holidayTitle?: string | undefined;
  isWorkingDay: boolean;
  isRestDay: boolean;
  isSetupMissing: boolean;
  missingAllocationsSummary: string[];
  timeline: MyDayPeriodItem[];
  syllabusTopics?:
    | Array<{ id: string; title: string; classSubjectId: string }>
    | undefined;
}

export interface TeacherWorkspaceScopeResult {
  isClassTeacher: boolean;
  homeroomSection: {
    sectionId: string;
    classId: string;
    className: string;
    sectionName: string;
    studentCount: number;
    roomNumber: string | null;
  } | null;
  subjectAllocations: Array<{
    sectionId: string;
    classId: string;
    className: string;
    sectionName: string;
    classSubjectId: string;
    subjectId: string;
    subjectName: string;
    isAlsoHomeroom: boolean;
    studentCount: number;
  }>;
}

export interface CompiledReportCardMatrixResult {
  section: {
    id: string;
    name: string;
    className: string;
    classId: string;
  };
  currentTerm: {
    id: string;
    name: string;
  } | null;
  terms: Array<{
    id: string;
    name: string;
  }>;
  subjects: Array<{
    id: string;
    name: string;
    code: string | null;
    isMySubject: boolean;
  }>;
  students: Array<{
    studentId: string;
    name: string;
    admissionNumber: string;
    rollNumber: string | null;
    marks: Record<
      string,
      { marksObtained: number | null; maxMarks: number | null; isAbsent: boolean }
    >;
    totalMarksObtained: number;
    maxTotalMarks: number;
    percentage: number;
    remarks: string | null;
    conductGrade: string | null;
    signedOffAt: string | null;
    signedOffByName: string | null;
  }>;
  canSignOff: boolean;
}

export async function getTeacherMyDayTimeline(
  dateStr?: string,
): Promise<TeacherMyDayTimelineResult> {
  return await serverTrpcQuery<TeacherMyDayTimelineResult>(
    "teacher.getMyDayTimeline",
    dateStr !== undefined ? { dateStr } : undefined,
  );
}

export async function completeLessonPlanAction(payload: {
  lessonPlanId?: string | undefined;
  title?: string | undefined;
  chapterName?: string | undefined;
  classSubjectId?: string | undefined;
  sectionId?: string | undefined;
  syllabusTopicId?: string | undefined;
  objectives?: string | undefined;
  teachingMethods?: string | undefined;
  resources?: string | undefined;
  homework?: string | undefined;
}) {
  const res = await serverTrpcMutation<{
    success: boolean;
    message?: string;
  }>("teacher.completeLessonPlan", payload);
  revalidatePath("/teacher/classes");
  revalidatePath("/teacher/dashboard");
  return res;
}

export async function getTeacherSectionRosters(sectionIdParam?: string): Promise<{
  sections: TeacherSectionSummary[];
  selectedSectionId: string;
  students: StudentRosterRow[];
}> {
  return await serverTrpcQuery("teacher.getSectionRosters", {
    ...(sectionIdParam !== undefined ? { sectionId: sectionIdParam } : {}),
  });
}

export async function getTeacherStudent360Drawer(
  studentId: string,
): Promise<Student360Data | null> {
  return await serverTrpcQuery<Student360Data | null>(
    "teacher.getStudent360Drawer",
    { studentId },
  );
}

export async function getTeacherWorkspaceScope(): Promise<TeacherWorkspaceScopeResult> {
  return await serverTrpcQuery<TeacherWorkspaceScopeResult>(
    "teacher.getWorkspaceScope",
  );
}

export async function getCompiledReportCardMatrix(
  sectionId: string,
  termId?: string,
): Promise<CompiledReportCardMatrixResult> {
  return await serverTrpcQuery<CompiledReportCardMatrixResult>(
    "teacher.getCompiledReportCardMatrix",
    {
      sectionId,
      ...(termId !== undefined ? { termId } : {}),
    },
  );
}

export async function saveHomeroomRemarks(payload: {
  studentId: string;
  academicTermId: string;
  remarks: string;
  conductGrade?: string | null;
}) {
  const res = await serverTrpcMutation<{ success: boolean; message?: string }>(
    "teacher.saveHomeroomRemarks",
    payload,
  );
  revalidatePath("/teacher/classes");
  return res;
}
