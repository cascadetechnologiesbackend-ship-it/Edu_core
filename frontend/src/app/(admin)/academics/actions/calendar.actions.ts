import { trpcMutation, trpcQuery } from "@/lib/apiClient";

export async function getAcademicYears() {
  return await trpcQuery<any[]>("academics.calendar.getYears");
}

export async function saveAcademicYear(data: {
  id?: string;
  label: string;
  startDate: string;
  endDate: string;
  isActive?: boolean;
}) {
  return await trpcMutation<{ success: true; id: string }>(
    "academics.calendar.saveYear",
    data,
  );
}

export async function activateAcademicYear(id: string) {
  return await trpcMutation<{ success: true }>(
    "academics.calendar.activateYear",
    { id },
  );
}

export async function getAcademicTerms(academicYearId?: string) {
  return await trpcQuery<any[]>(
    "academics.calendar.getTerms",
    academicYearId ? { academicYearId } : undefined,
  );
}

export async function saveAcademicTerm(data: {
  id?: string;
  name: string;
  startDate: string;
  endDate: string;
  sortOrder?: number;
  academicYearId?: string;
}) {
  return await trpcMutation<{ success: true }>(
    "academics.calendar.saveTerm",
    data,
  );
}

export async function deleteAcademicTerm(id: string) {
  return await trpcMutation<{ success: true }>(
    "academics.calendar.deleteTerm",
    { id },
  );
}

export async function getCalendarEvents(academicYearId?: string) {
  return await trpcQuery<any[]>(
    "academics.calendar.getEvents",
    academicYearId ? { academicYearId } : undefined,
  );
}

export async function saveCalendarEvent(data: {
  id?: string;
  title: string;
  eventType:
    | "HOLIDAY"
    | "EVENT"
    | "EXAM"
    | "PTM"
    | "SPORTS"
    | "CULTURAL"
    | "WORKING_SATURDAY"
    | "VACATION";
  startDate: string;
  endDate: string;
  description?: string | null;
  isWorkingDay?: boolean;
  termId?: string | null;
  academicYearId?: string;
}) {
  return await trpcMutation<{ success: true; id: string }>(
    "academics.calendar.saveEvent",
    data,
  );
}

export async function archiveCalendarEvent(id: string) {
  return await trpcMutation<{ success: true }>(
    "academics.calendar.archiveEvent",
    { id },
  );
}

export interface HolidayImportPreviewItem {
  key: string;
  title: string;
  eventType: "HOLIDAY" | "VACATION" | "EVENT" | "WORKING_SATURDAY";
  startDate: string;
  endDate: string;
  description: string;
  isWorkingDay: boolean;
  category: "NATIONAL" | "FESTIVAL" | "STATE" | "OBSERVANCE";
  stateCode?: string;
  isLunarTentative?: boolean;
  selectedByDefault: boolean;
  alreadyExists: boolean;
}

export interface HolidayImportPreviewResult {
  source: "preset" | "google_calendar" | "preset_fallback";
  warning?: string;
  windowStart: string;
  windowEnd: string;
  stateCode: string | null;
  items: HolidayImportPreviewItem[];
}

export async function previewHolidayImport(input: {
  source: "PRESET" | "GOOGLE_INDIA" | "CUSTOM_ICS";
  customUrl?: string;
  stateCode?: string | null;
  academicYearId?: string;
}) {
  return await trpcMutation<HolidayImportPreviewResult>(
    "academics.calendar.previewHolidayImport",
    input,
  );
}

export async function bulkSaveCalendarEvents(input: {
  academicYearId?: string;
  sourceLabel?: string;
  events: Array<{
    title: string;
    eventType:
      | "HOLIDAY"
      | "EVENT"
      | "EXAM"
      | "PTM"
      | "SPORTS"
      | "CULTURAL"
      | "WORKING_SATURDAY"
      | "VACATION";
    startDate: string;
    endDate: string;
    description?: string | null;
    isWorkingDay?: boolean;
    termId?: string | null;
  }>;
}) {
  return await trpcMutation<{
    success: true;
    insertedCount: number;
    skippedCount: number;
    events: Array<{
      id: string;
      title: string;
      eventType: string;
      startDate: string;
      endDate: string;
      description: string | null;
      isWorkingDay: boolean;
      termId: string | null;
    }>;
  }>("academics.calendar.bulkSaveEvents", input);
}

export async function exportCalendarIcs(academicYearId?: string) {
  return await trpcQuery<{
    filename: string;
    content: string;
    count: number;
  }>(
    "academics.calendar.exportIcs",
    academicYearId ? { academicYearId } : undefined,
  );
}
