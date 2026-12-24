"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import type { SelfProfileUpdateInput } from "@schoolmitra/validators";
import { getBackendInternalUrl } from "@/lib/apiClient";
import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export interface CompletenessItem {
  key: string;
  label: string;
  weight: number;
  isComplete: boolean;
}

export interface CompletenessResult {
  percent: number;
  completedWeight: number;
  totalWeight: number;
  missing: string[];
  completed: string[];
  items: CompletenessItem[];
}

export interface DecryptedSelfProfile {
  id: string;
  personId: string;
  role: string;
  email: string;
  schoolId: string | null;
  firstName: string;
  middleName?: string | null | undefined;
  lastName: string;
  mobile: string;
  gender: string;
  dateOfBirth?: string | null | undefined;
  aadhaarLast4?: string | null | undefined;
  photoS3Key?: string | null | undefined;
  avatarUrl?: string | null | undefined;
  address?: string | null | undefined;
  emergencyContact?: string | null | undefined;
  bloodGroup?: string | null | undefined;
  preferredLanguage: string;
  prefersDarkMode: boolean;
  mustChangePassword: boolean;
  isEmailVerified: boolean;
  isMobileVerified: boolean;
}

export interface SecurityProfileSummary {
  totpEnabled: boolean;
  lastLoginAt: string | null;
  passwordChangedAt: string | null;
  createdAt: string | null;
  activeSessionCount: number;
}

export interface SchoolProfileSummary {
  id: string;
  name: string;
  slug: string;
  board: string;
  city?: string | undefined;
  state?: string | undefined;
  logoUrl?: string | null | undefined;
}

export interface ReadOnlyProfileDetails {
  designationName?: string | undefined;
  departmentName?: string | undefined;
  employeeCode?: string | undefined;
  joiningDate?: string | undefined;
  confirmationDate?: string | undefined;
  contractType?: string | undefined;
  qualification?: string | undefined;
  experience?: string | undefined;
  isTeaching?: boolean | undefined;
  isHod?: boolean | undefined;
  state?: string | undefined;
  district?: string | undefined;
  pincode?: string | undefined;
  panMasked?: string | undefined;
  bankNameMasked?: string | undefined;
  bankIfscMasked?: string | undefined;
  bankAccountLast4?: string | undefined;
  hasStaffRecord?: boolean | undefined;
  leaveBalances?: Array<{
    leaveType: string;
    allocated: number;
    used: number;
    carriedForward: number;
  }> | undefined;
  stewardships?: Array<{
    role: string;
    isActing: boolean;
    status: string;
  }> | undefined;
  admissionNumber?: string | undefined;
  studentIdentifier?: string | undefined;
  className?: string | undefined;
  sectionName?: string | undefined;
  rollNumber?: string | undefined;
  rollNumberStatus?: string | undefined;
  admissionDate?: string | undefined;
  previousSchool?: string | undefined;
  category?: string | undefined;
  motherTongue?: string | undefined;
  religion?: string | undefined;
  nationality?: string | undefined;
  penNumber?: string | undefined;
  penStatus?: string | undefined;
  apaarMasked?: string | undefined;
  apaarStatus?: string | undefined;
  boardRollNumber?: string | undefined;
  optInTransport?: boolean | undefined;
  optInHostel?: boolean | undefined;
  rteApplicant?: boolean | undefined;
  isCwsn?: boolean | undefined;
  busPass?: {
    passNumber?: string | undefined;
    routeName?: string | undefined;
    stopName?: string | undefined;
  } | null | undefined;
  guardians?: Array<{
    name: string;
    relation: string;
    mobile?: string | undefined;
    isPrimary: boolean;
    isEmergency: boolean;
  }> | undefined;
  licenceNumber?: string | undefined;
  driverIsActive?: boolean | undefined;
  driverStaffLinked?: boolean | undefined;
  assignedVehicle?: string | undefined;
  vehicleDetails?: {
    busNumber: string;
    registrationNumber: string;
    make?: string | undefined;
    model?: string | undefined;
    yearOfManufacture?: number | undefined;
    capacity?: number | undefined;
    fitnessCertExpiryDate?: string | undefined;
    insuranceExpiryDate?: string | undefined;
    conductorName?: string | undefined;
    conductorMobile?: string | undefined;
  } | null | undefined;
  assignedRoute?: {
    routeName: string;
    routeCode?: string | undefined;
    stopCount: number;
  } | null | undefined;
  relation?: string | undefined;
  occupation?: string | undefined;
  isPrimaryContact?: boolean | undefined;
  isEmergencyContact?: boolean | undefined;
  hasConsentAuthority?: boolean | undefined;
  linkedWards?: Array<{
    id: string;
    fullName: string;
    admissionNumber: string;
    className?: string | undefined;
    sectionName?: string | undefined;
    rollNumber?: string | undefined;
  }> | undefined;
  notificationPreferences?: {
    tierOptOuts: string[];
    quietHoursStart: string | null;
    quietHoursEnd: string | null;
  } | undefined;
  activeConsents?: Array<{
    purpose: string;
    grantedAt: string;
  }> | undefined;
  classTeacherName?: string | undefined;
  classTeacherDesignation?: string | undefined;
}

export interface SelfProfileResult {
  success: boolean;
  profile?: DecryptedSelfProfile | undefined;
  completeness?: CompletenessResult | undefined;
  readOnlyDetails?: ReadOnlyProfileDetails | undefined;
  security?: SecurityProfileSummary | undefined;
  schoolSummary?: SchoolProfileSummary | null | undefined;
  error?: string | undefined;
}

export interface OnboardingDocRow {
  id: string;
  documentType: string;
  fileName: string;
  fileS3Key: string;
  createdAt: string;
}

export interface OnboardingDocumentsStatus {
  hasStaffRecord: boolean;
  staffId: string | null;
  schoolId: string | null;
  documents: OnboardingDocRow[];
  uploadedTypes: string[];
  missingMandatoryTypes: string[];
  isOnboardingComplete: boolean;
}

export async function getSelfProfileAction(): Promise<SelfProfileResult> {
  try {
    return await serverTrpcQuery<SelfProfileResult>("account.getSelfProfile");
  } catch (err: any) {
    console.error("[PROFILE ACTION] getSelfProfileAction error:", err);
    return { success: false, error: err?.message || "Failed to retrieve profile" };
  }
}

export async function updateSelfProfileAction(
  data: SelfProfileUpdateInput,
): Promise<{ success: boolean; error?: string }> {
  return await serverTrpcMutation<{ success: boolean; error?: string }>(
    "account.updateSelfProfile",
    data,
  );
}

export async function changePasswordAction(input: {
  currentPassword: string;
  newPassword: string;
  confirmPassword: string;
}): Promise<{ success: boolean; message?: string; code?: string }> {
  return await serverTrpcMutation("account.changePassword", input);
}

export async function deleteAvatarAction(): Promise<{ success: boolean; error?: string }> {
  return await serverTrpcMutation("account.deleteAvatar");
}

export async function listMySessionsAction(): Promise<
  Array<{
    id: string;
    ipAddress: string;
    userAgent: string;
    createdAt: string;
    expiresAt: string;
    isCurrentSession: boolean;
  }>
> {
  return await serverTrpcQuery("account.listMySessions");
}

export async function revokeMySessionAction(sessionId: string): Promise<{ success: boolean; error?: string }> {
  return await serverTrpcMutation("account.revokeMySession", { sessionId });
}

export async function revokeAllOtherSessionsAction(): Promise<{ success: boolean }> {
  return await serverTrpcMutation("account.revokeAllOtherSessions");
}

export async function getMySecurityEventsAction(): Promise<
  Array<{ id: string; action: string; ipAddress: string; createdAt: string }>
> {
  return await serverTrpcQuery("account.getMySecurityEvents");
}

export async function updateMyNotificationPreferencesAction(input: {
  tierOptOuts?: string[];
  quietHoursStart?: string | null;
  quietHoursEnd?: string | null;
}): Promise<{ success: boolean; error?: string }> {
  return await serverTrpcMutation("account.updateMyNotificationPreferences", input);
}

export async function uploadAvatarAction(
  formData: FormData,
): Promise<{ success: boolean; avatarUrl?: string; s3Key?: string; error?: string }> {
  try {
    const cookieHeader = cookies()
      .getAll()
      .map((c) => `${c.name}=${c.value}`)
      .join("; ");
    const res = await fetch(`${getBackendInternalUrl()}/api/profile/avatar`, {
      method: "POST",
      headers: cookieHeader ? { cookie: cookieHeader } : {},
      body: formData,
      cache: "no-store",
    });
    const data = (await res.json().catch(() => null)) as {
      success?: boolean;
      avatarUrl?: string;
      s3Key?: string;
      error?: string;
    } | null;
    if (!data) {
      return { success: false, error: "Invalid response from upload service" };
    }
    return {
      success: Boolean(data.success),
      ...(data.avatarUrl !== undefined ? { avatarUrl: data.avatarUrl } : {}),
      ...(data.s3Key !== undefined ? { s3Key: data.s3Key } : {}),
      ...(data.error !== undefined ? { error: data.error } : {}),
    };
  } catch (err: any) {
    return { success: false, error: err?.message || "Failed to upload avatar" };
  }
}

export async function getMyOnboardingDocumentsStatus(): Promise<OnboardingDocumentsStatus> {
  return await serverTrpcQuery<OnboardingDocumentsStatus>("account.getMyOnboardingDocumentsStatus");
}

export async function saveMyStaffDocument(input: {
  documentType: string;
  fileName: string;
  fileS3Key: string;
}) {
  const res = await serverTrpcMutation<{
    success: boolean;
    error?: string;
    staffId?: string;
    document?: OnboardingDocRow;
  }>("account.saveMyStaffDocument", input);
  if (res.success) {
    revalidatePath("/teacher");
    revalidatePath("/teacher/profile");
    if (res.staffId) revalidatePath(`/hr/staff/${res.staffId}`);
  }
  return res;
}

export async function deleteMyStaffDocument(docId: string) {
  const res = await serverTrpcMutation<{
    success: boolean;
    error?: string;
    staffId?: string;
  }>("account.deleteMyStaffDocument", { docId });
  if (res.success) {
    revalidatePath("/teacher");
    revalidatePath("/teacher/profile");
    if (res.staffId) revalidatePath(`/hr/staff/${res.staffId}`);
  }
  return res;
}

export async function getMyStaffDocumentPreviewUrl(docId: string) {
  return await serverTrpcQuery<{
    success: boolean;
    url?: string;
    fileName?: string;
    error?: string;
  }>("account.getMyStaffDocumentPreviewUrl", { docId });
}
