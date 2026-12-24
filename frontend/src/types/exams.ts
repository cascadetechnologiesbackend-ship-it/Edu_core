export type ClassGroup =
  | "NURSERY_UKG"
  | "CLASS_1_5"
  | "CLASS_6_8"
  | "CLASS_9_10"
  | "CLASS_11_12";

export type AdmitCardHoldCategory =
  | "FEE_DUES"
  | "ATTENDANCE_BELOW_75"
  | "OTHER";

export type AttendanceCondonationStatus =
  | "NONE"
  | "SCHOOL_INTERNAL_APPROVED"
  | "BOARD_CONDONATION_REF_LOGGED";

export type ExamInvigilatorRole = "CHIEF" | "ASSISTANT" | "SCRIBE_SUPERVISOR";

export interface ActiveHoldSummary {
  id: string;
  holdCategory: AdmitCardHoldCategory;
  reason: string;
  condonationStatus: AttendanceCondonationStatus;
  condonationRef: string | null;
  attendancePercentage: number | null;
}

export interface HallTicketEligibilityResult {
  studentId: string;
  admissionNumber: string | null;
  eligible: boolean;
  blockedReasons: string[];
  blockedCategories: AdmitCardHoldCategory[];
  watermarkTexts: string[];
  feeLockMode: "OFF" | "SOFT" | "HARD";
  unpaidBalance: number;
  feeLockThreshold: number;
  attendanceLockMode: "OFF" | "SOFT" | "HARD";
  minAttendancePct: number;
  attendancePercentage: number | null;
  attendanceStatus:
    | "OK"
    | "BELOW_THRESHOLD"
    | "CONDONED"
    | "NO_ATTENDANCE_DATA";
  totalDaysPresent: number;
  totalWorkingDays: number;
  condonationStatus: AttendanceCondonationStatus;
  condonationRef: string | null;
  activeHolds: ActiveHoldSummary[];
  hasReleasedFeeOverride: boolean;
}

export interface RoomProposalItem {
  roomId: string;
  code: string;
  name: string;
  building: string | null;
  floor: number | null;
  capacity: number;
  isWheelchairAccessible: boolean;
  isAccessible: boolean;
  roomType: string;
  hasConflict: boolean;
  conflictReasons: string[];
  recommended: boolean;
}

export interface SeatingProposalResult {
  examId: string;
  scheduleId: string;
  examDate: string;
  startTime: string;
  durationMinutes: number;
  classId: string;
  className: string;
  totalActiveStudents: number;
  heldStudentsCount: number;
  cwsnCount: number;
  scribeCount: number;
  accessibleSeatsRequired: number;
  totalSeatsAvailable: number;
  accessibleSeatsAvailable: number;
  hasSufficientAccessibleCapacity: boolean;
  hasSufficientTotalCapacity: boolean;
  proposedRooms: RoomProposalItem[];
}

export interface StudentEnrollmentRecord {
  id: string;
  studentId: string;
  classSubjectId: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  isElective: boolean;
  isElectiveTaken: boolean;
  enrollmentStatus: "ACTIVE" | "DROPPED" | "COMPLETED";
}

export interface ClassEnrollmentMatrixResult {
  classId: string;
  className: string;
  subjects: {
    classSubjectId: string;
    subjectId: string;
    code: string;
    name: string;
    isElective: boolean;
  }[];
  students: {
    studentId: string;
    admissionNumber: string;
    rollNumber: string | null;
    name: string;
    sectionName: string | null;
    enrollments: Record<string, boolean>;
  }[];
}

export type DistributionAction =
  | "CREATE"
  | "PRESERVE_EXISTING"
  | "PROTECTED_HAS_MARKS";

export interface DistributionProposal {
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  isElective: boolean;
  componentId: string | null;
  componentName: string | null;
  maxMarks: number;
  passingMarks: number;
  sortOrder: number;
  action: DistributionAction;
  reason?: string;
  existingDistributionId?: string | undefined;
}

export interface GenerateDistributionsResult {
  success: boolean;
  previewOnly: boolean;
  totalEligible: number;
  createdCount: number;
  preservedCount: number;
  protectedCount: number;
  proposals: DistributionProposal[];
  message?: string;
}

export function mapGradeLevelToClassGroup(gradeLevel: string): ClassGroup {
  const norm = (gradeLevel || "").toUpperCase().trim().replace(/[-\s]+/g, "_");

  if (
    norm === "NURSERY" ||
    norm === "LKG" ||
    norm === "UKG" ||
    norm.includes("NURS") ||
    norm.includes("PRE_PRI")
  ) {
    return "NURSERY_UKG";
  }

  const match = norm.match(/\d+/);
  if (match) {
    const classNum = parseInt(match[0], 10);
    if (classNum >= 1 && classNum <= 5) return "CLASS_1_5";
    if (classNum >= 6 && classNum <= 8) return "CLASS_6_8";
    if (classNum === 9 || classNum === 10) return "CLASS_9_10";
    if (classNum === 11 || classNum === 12) return "CLASS_11_12";
  }

  if (norm.includes("SEC") || norm.includes("HIGH")) return "CLASS_9_10";
  if (norm.includes("MID")) return "CLASS_6_8";
  if (norm.includes("PRI")) return "CLASS_1_5";

  return "CLASS_1_5";
}
