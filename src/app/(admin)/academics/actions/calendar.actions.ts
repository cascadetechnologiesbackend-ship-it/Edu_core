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
  return await trpcMutation<{ success: true }>(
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
