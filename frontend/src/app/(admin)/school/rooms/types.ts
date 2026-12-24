export type RoomType = "CLASSROOM" | "LAB" | "HALL" | "LIBRARY" | "OTHER";
export type LabCategory =
  | "NONE"
  | "PHYSICS"
  | "CHEMISTRY"
  | "BIOLOGY"
  | "COMPUTER"
  | "COMPOSITE"
  | "VOCATIONAL"
  | "LANGUAGE";

export interface UpsertRoomInput {
  id?: string | undefined;
  code: string;
  name: string;
  building?: string | null | undefined;
  floor?: number | null | undefined;
  capacity: number;
  roomType?: RoomType | undefined;
  labCategory?: LabCategory | undefined;
  isWheelchairAccessible?: boolean | undefined;
  isExamUsable?: boolean | undefined;
  isActive?: boolean | undefined;
}

export interface RoomReferencingEntity {
  type: "SECTION" | "TIMETABLE_PERIOD" | "EXAM_SCHEDULE" | "EXAM_ROOM_ALLOCATION";
  id: string;
  label: string;
}

export interface RoomWithUsage {
  id: string;
  schoolId: string;
  code: string;
  name: string;
  building: string | null;
  floor: number | null;
  capacity: number;
  roomType: RoomType;
  labCategory: LabCategory;
  isWheelchairAccessible: boolean;
  isExamUsable: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  linkedSectionsCount: number;
  linkedPeriodsCount: number;
  linkedExamSchedulesCount: number;
}

export interface UpsertRoomResult {
  success: boolean;
  room?: Omit<RoomWithUsage, "linkedSectionsCount" | "linkedPeriodsCount" | "linkedExamSchedulesCount"> & {
    linkedSectionsCount?: number;
    linkedPeriodsCount?: number;
    linkedExamSchedulesCount?: number;
  };
  errorCode?: "INVALID_INPUT" | "INVALID_CAPACITY" | "ROOM_CODE_EXISTS" | "NOT_FOUND";
  error?: string;
}

export interface SoftDeleteRoomResult {
  success: boolean;
  roomId?: string;
  errorCode?: "NOT_FOUND" | "ROOM_IN_USE";
  error?: string;
  referencingEntities?: RoomReferencingEntity[];
}

export interface BackfillRoomsResult {
  success: boolean;
  createdCount: number;
  linkedCount: number;
}
