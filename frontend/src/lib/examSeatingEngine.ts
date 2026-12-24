export type ExamInvigilatorRole = "CHIEF" | "ASSISTANT" | "SCRIBE_SUPERVISOR";

export interface SeatingGridSeat {
  id: string;
  studentId: string;
  studentName: string;
  admissionNumber: string;
  rollNumber: string | null;
  sectionName: string | null;
  seatNumber: string;
  hallTicketNumber: string;
  requiresGroundFloor: boolean;
  compensatoryMinutes: number;
  cwsnAccommodationNote: string | null;
  isCwsn: boolean;
  cwsnNeedsScribe: boolean;
}

export interface SeatingGridRoom {
  allocationId: string;
  roomId: string;
  roomCode: string;
  roomName: string;
  building: string | null;
  floor: number | null;
  isWheelchairAccessible: boolean;
  status: "DRAFT" | "PUBLISHED";
  version: number;
  seatsAllocated: number;
  capacity: number;
  invigilators: {
    userId: string;
    name: string;
    email: string;
    role: ExamInvigilatorRole;
  }[];
  seats: SeatingGridSeat[];
}

export interface SeatingGridResult {
  scheduleId: string;
  examId: string;
  examName: string;
  subjectName: string;
  className: string;
  examDate: string;
  startTime: string;
  durationMinutes: number;
  mode: "INVIGILATOR" | "NOTICE_BOARD";
  status: "DRAFT" | "PUBLISHED" | "NONE";
  version: number;
  rooms: SeatingGridRoom[];
}
