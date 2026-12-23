import { trpcQuery, trpcMutation } from "@/lib/apiClient";
import type { SchoolProfileUpdateInput } from "@schoolmitra/validators";
import type { CompletenessResult } from "@/lib/profileCompleteness";

export interface Milestone {
  key: string;
  name: string;
  isComplete: boolean;
  metric: string;
}

export interface OperationalMilestone {
  key:
    | "bellSchedulePeriods"
    | "sectionsWithTimetable"
    | "feePricing"
    | "teacherAllocations"
    | "studentEnrollment";
  name: string;
  isComplete: boolean;
  status: "COMPLETE" | "PARTIAL" | "NOT_STARTED";
  metric: string;
  details?: Record<string, any>;
}

export interface ConfigurationHealthStats {
  isProvisioned: boolean;
  provisionedAt?: string | undefined;
  blueprintVersion?: string | undefined;
  configurationScore: number;
  operationalScore: number;
  overallScore: number;
  isOperationallyReady: boolean;
  configurationMilestones: Milestone[];
  operationalMilestones: OperationalMilestone[];
  classesCount: number;
  sectionsCount: number;
  subjectsCount: number;
  feeHeadsCount: number;
  salaryTemplatesCount: number;
  holidaysCount: number;
  hasActiveAcademicYear: boolean;
  bellScheduleCount: number;
  totalActiveSections: number;
  sectionsWithTimetableCount: number;
  pricedFeeHeadsCount: number;
  unpricedFeeHeadsCount: number;
  activeTeacherAllocationsCount: number;
  enrolledStudentsCount: number;
  categories: {
    key: string;
    title: string;
    description: string;
    href: string;
    secondaryHref?: string;
    secondaryLabel?: string;
    status: "COMPLETE" | "PARTIAL" | "NOT_STARTED";
    metric: string;
    nextBestAction?: {
      label: string;
      href: string;
    };
  }[];
}

export async function getSchoolProfile(): Promise<{
  school: any;
  completeness: CompletenessResult;
}> {
  return await trpcQuery("settings.schoolSetup.getProfile");
}

export async function updateSchoolProfile(
  data: SchoolProfileUpdateInput,
): Promise<{ school: any; completeness: CompletenessResult }> {
  return await trpcMutation("settings.schoolSetup.updateProfile", data);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export async function uploadSchoolLogo(formData: FormData): Promise<{
  school: any;
  completeness: CompletenessResult;
}> {
  const file = formData.get("logo") as File | null;
  if (!file) {
    throw new Error("No file provided");
  }

  const allowedTypes = [
    "image/jpeg",
    "image/png",
    "image/webp",
    "image/svg+xml",
  ];
  if (!allowedTypes.includes(file.type)) {
    throw new Error(
      "Invalid image format. Allowed formats: PNG, JPEG, WebP, SVG.",
    );
  }
  if (file.size > 2 * 1024 * 1024) {
    throw new Error("Logo image must be smaller than 2MB.");
  }

  const fileBase64 = arrayBufferToBase64(await file.arrayBuffer());
  return await trpcMutation("settings.schoolSetup.uploadLogoBase64", {
    fileBase64,
    mimeType: file.type as
      | "image/jpeg"
      | "image/png"
      | "image/webp"
      | "image/svg+xml",
  });
}

export async function setupSchool(
  data: Record<string, unknown>,
): Promise<{ success: boolean }> {
  return await trpcMutation("settings.schoolSetup.setupSchool", data);
}

export async function getSchoolConfigurationHealthAction(): Promise<ConfigurationHealthStats> {
  return await trpcQuery("settings.schoolSetup.getConfigurationHealth");
}
