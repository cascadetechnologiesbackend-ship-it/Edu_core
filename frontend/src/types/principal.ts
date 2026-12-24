export interface PrincipalPendingMarksApprovalItem {
  id: string;
  examId: string;
  examName: string;
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  submittedByName: string;
  submittedAt: string | null;
}

export interface PrincipalPendingStaffLeaveItem {
  id: string;
  staffId: string;
  staffName: string;
  leaveTypeName: string;
  startDate: string;
  endDate: string;
  totalDays: string;
  reason: string;
  status: string;
}

export interface PrincipalPendingStudentLeaveItem {
  id: string;
  studentId: string;
  studentName: string;
  admissionNumber: string;
  leaveType: string;
  startDate: string;
  endDate: string;
  reason: string;
}

export interface PrincipalConsoleMetrics {
  activeSectionsCount: number;
  activeTeachingStaffCount: number;
  todayStudentAttendance: {
    totalMarked: number;
    presentCount: number;
    ratePercent: number;
    formattedPercent: string;
    isMarkedToday: boolean;
  };
  pendingExamVerificationsCount: number;
  staffAttendanceRate?: {
    totalMarked: number;
    presentCount: number;
    ratePercent: number;
    formattedPercent: string;
  };
  approvalQueue?: {
    pendingMarksApprovals: PrincipalPendingMarksApprovalItem[];
    pendingStaffLeaves: PrincipalPendingStaffLeaveItem[];
    pendingStudentLeaves: PrincipalPendingStudentLeaveItem[];
    pendingFeeConcessionsCount: number;
    pendingFeeRefundsCount: number;
    pendingFeeRefundsAmount: number;
  };
  oversight?: {
    examProgress: Array<{
      id: string;
      name: string;
      startDate: string;
      endDate: string;
      isLocked: boolean;
      submittedCount: number;
      lockedCount: number;
      totalTrackedCount: number;
    }>;
    attendanceExceptions: {
      unmarkedSectionsCount: number;
      unmarkedSectionNames: string[];
      lowAttendanceSections: Array<{
        sectionId: string;
        sectionLabel: string;
        presentCount: number;
        totalMarked: number;
        ratePercent: number;
      }>;
    };
    teacherCoverageToday: {
      onLeaveCount: number;
      staffOnLeaveNames: string[];
      pendingSubstitutionsCount: number;
      coveredSubstitutionsCount: number;
    };
    financeOverview: {
      collectedToday: number;
      collectedLast30Days: number;
      totalOutstanding: number;
      agingBuckets: {
        days0to30: number;
        days31to60: number;
        days61to90: number;
        days90Plus: number;
      };
    };
    syllabusPacing?: {
      totalTopics: number;
      completedTopics: number;
      inProgressTopics: number;
      completionPercent: number;
    };
    gradingSla?: {
      overdueUngradedCount: number;
      totalUngradedCount: number;
    };
  };
}
