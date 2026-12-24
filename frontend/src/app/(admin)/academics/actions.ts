import { trpcMutation, trpcQuery } from "@/lib/apiClient";
import {
  upsertClassTeacherAssignment,
  checkClassTeacherAssignmentConflict,
  setClassSubjectLead,
} from "./actions/teacher-assignment.actions";
import {
  getAcademicYears,
  saveAcademicYear,
  activateAcademicYear,
  getAcademicTerms,
  saveAcademicTerm,
  deleteAcademicTerm,
  getCalendarEvents,
  saveCalendarEvent,
  archiveCalendarEvent,
} from "./actions/calendar.actions";
import {
  getBellSchedule,
  saveBellSchedulePeriod,
  deleteBellSchedulePeriod,
  getSectionTimetable,
  saveTimetablePeriod,
  deleteTimetablePeriod,
  createSubstitution,
  updateSubstitutionStatus,
  saveTimetableSubstitution,
  getSubstitutionsForDate,
  getPendingSubstitutions,
  getPendingSubstitutionsCount,
  generateSectionTimetablePreview,
  commitSectionTimetable,
} from "./actions/timetable.actions";
import {
  getSyllabusUnits,
  saveSyllabusUnit,
  archiveSyllabusUnit,
  restoreSyllabusUnit,
  getSyllabusChapters,
  saveSyllabusChapter,
  archiveSyllabusChapter,
  restoreSyllabusChapter,
  getSyllabusTopics,
  saveSyllabusTopic,
  archiveSyllabusTopic,
  restoreSyllabusTopic,
} from "./actions/syllabus.actions";
import {
  getAssessments,
  saveAssessment,
  archiveAssessment,
} from "./actions/assessment.actions";
import {
  createClassSetup,
  getClassWithDetails,
  getClassHubOverview,
  getSectionSubjectTeachers,
  assignSectionTeacher,
  deleteClass,
} from "./actions/class-setup.actions";
import {
  getClassSyllabusProgress,
  getSubjectSyllabusProgress,
  getTeacherWorkloadReport,
  getAssignmentCompletionReport,
  getAcademicActivityReport,
  getClassSyllabusProgressReport,
} from "./actions/reports.actions";

export {
  upsertClassTeacherAssignment,
  checkClassTeacherAssignmentConflict,
  setClassSubjectLead,
  getAcademicYears,
  saveAcademicYear,
  activateAcademicYear,
  getAcademicTerms,
  saveAcademicTerm,
  deleteAcademicTerm,
  getCalendarEvents,
  saveCalendarEvent,
  archiveCalendarEvent,
  getBellSchedule,
  saveBellSchedulePeriod,
  deleteBellSchedulePeriod,
  getSectionTimetable,
  saveTimetablePeriod,
  deleteTimetablePeriod,
  createSubstitution,
  updateSubstitutionStatus,
  saveTimetableSubstitution,
  getSubstitutionsForDate,
  getPendingSubstitutions,
  getPendingSubstitutionsCount,
  generateSectionTimetablePreview,
  commitSectionTimetable,
  getSyllabusUnits,
  saveSyllabusUnit,
  archiveSyllabusUnit,
  restoreSyllabusUnit,
  getSyllabusChapters,
  saveSyllabusChapter,
  archiveSyllabusChapter,
  restoreSyllabusChapter,
  getSyllabusTopics,
  saveSyllabusTopic,
  archiveSyllabusTopic,
  restoreSyllabusTopic,
  getAssessments,
  saveAssessment,
  archiveAssessment,
  createClassSetup,
  getClassWithDetails,
  getClassHubOverview,
  getSectionSubjectTeachers,
  assignSectionTeacher,
  deleteClass,
  getClassSyllabusProgress,
  getSubjectSyllabusProgress,
  getTeacherWorkloadReport,
  getAssignmentCompletionReport,
  getAcademicActivityReport,
  getClassSyllabusProgressReport,
};

export async function getClassrooms() {
  return await trpcQuery<any[]>("academics.getClassrooms");
}

export async function getTeachersList() {
  return await trpcQuery<any[]>("academics.getTeachersList");
}

export async function saveClassroom(data: {
  id?: string;
  gradeLevel: any;
  displayName: string;
  sortOrder: number;
}) {
  return await trpcMutation<{ success: true }>("academics.saveClassroom", data);
}

export async function saveSection(data: {
  id?: string | undefined;
  classId: string;
  name: string;
  capacity?: number | undefined;
  classTeacherId?: string | null | undefined;
  roomId?: string | null | undefined;
  roomNumber?: string | null | undefined;
  forceTransfer?: boolean | undefined;
}) {
  return await trpcMutation<any>("academics.saveSection", data);
}

export async function getSubjects() {
  return await trpcQuery<any[]>("academics.getSubjects");
}

export async function saveSubject(data: {
  id?: string;
  name: string;
  code: string;
  type?: "THEORY" | "PRACTICAL" | "CO_SCHOLASTIC" | "LANGUAGE" | "ACTIVITY";
  subjectType?:
    | "THEORY"
    | "PRACTICAL"
    | "CO_SCHOLASTIC"
    | "LANGUAGE"
    | "ACTIVITY";
  nameHindi?: string | null;
  maxMarks?: number;
  passingMarks?: number;
}) {
  return await trpcMutation<{ success: true }>("academics.saveSubject", data);
}

export async function getClassSubjects(classId: string) {
  return await trpcQuery<any[]>("academics.getClassSubjects", { classId });
}

export async function saveClassSubject(data: {
  id?: string;
  classId: string;
  subjectId: string;
  assignedTeacherId?: string | null;
  periodsPerWeek?: number;
  isElective?: boolean;
  overrideReason?: string | null;
}) {
  return await trpcMutation<{ success: true }>(
    "academics.saveClassSubject",
    data,
  );
}

export async function batchUpdateClassSubjectMappings(data: {
  toAdd: Array<{
    classId: string;
    subjectId: string;
    isElective?: boolean;
    periodsPerWeek?: number;
    assignedTeacherId?: string | null;
    overrideReason?: string | null;
  }>;
  toRemove: Array<{ classId: string; subjectId: string }>;
  toUpdate?: Array<{
    id: string;
    isElective?: boolean;
    periodsPerWeek?: number;
    assignedTeacherId?: string | null;
    overrideReason?: string | null;
  }>;
}) {
  return await trpcMutation<{
    success: true;
    leadUpdates: Array<{ classSubjectId: string; teacherId: string | null }>;
  }>("academics.batchUpdateClassSubjectMappings", data);
}

export async function getAssignments(sectionId: string, classSubjectId: string) {
  return await trpcQuery<any[]>("academics.getAssignments", {
    sectionId,
    classSubjectId,
  });
}

export async function saveAssignment(data: {
  id?: string;
  classSubjectId: string;
  sectionId: string;
  title: string;
  description: string;
  maxMarks?: number;
  dueDate: string;
  attachmentS3Key?: string | null;
  status: "DRAFT" | "PUBLISHED" | "CLOSED" | "GRADED";
}) {
  return await trpcMutation<{ success: true }>(
    "academics.saveAssignment",
    data,
  );
}

export async function getAssignmentSubmissions(assignmentId: string) {
  return await trpcQuery<any[]>("academics.getAssignmentSubmissions", {
    assignmentId,
  });
}

export async function gradeSubmission(data: {
  submissionId: string;
  marksAwarded?: number;
  marksObtained?: number;
  remarks?: string | null;
  feedback?: string | null;
}) {
  return await trpcMutation<{ success: true }>(
    "academics.gradeSubmission",
    data,
  );
}

export async function submitAssignment(data: {
  assignmentId: string;
  studentId: string;
  attachmentS3Key?: string | null;
  remarks?: string | null;
}) {
  return await trpcMutation<{ success: true }>(
    "academics.submitAssignment",
    data,
  );
}

export async function getLessonPlans(classSubjectId: string) {
  return await trpcQuery<any[]>("academics.getLessonPlans", {
    classSubjectId,
  });
}

export async function saveLessonPlan(data: {
  id?: string;
  classSubjectId: string;
  syllabusTopicId?: string | null;
  title: string;
  chapterName: string;
  ncertReference?: string | null;
  objectives?: string | null;
  plannedDate?: string | null;
  completedDate?: string | null;
  status: "PLANNED" | "IN_PROGRESS" | "COMPLETED";
}) {
  return await trpcMutation<{ success: true }>(
    "academics.saveLessonPlan",
    data,
  );
}
