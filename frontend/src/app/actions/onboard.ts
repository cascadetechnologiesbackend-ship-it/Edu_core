"use server";

import { serverTrpcMutation } from "@/lib/serverApiClient";

export interface ClassSetupItem {
  gradeLevel: string;
  displayName: string;
  sections: string[];
  subjectCodes?: string[];
}

export interface SubjectSetupItem {
  name: string;
  code: string;
  subjectType: "THEORY" | "PRACTICAL" | "CO_SCHOLASTIC" | "LANGUAGE" | "ACTIVITY";
  applicableClassGroups?: string[];
}

export interface FeeHeadSetupItem {
  name: string;
  code: string;
  category: "RECURRING" | "ONE_TIME" | "OPTIONAL";
  headType:
    | "TUITION"
    | "ADMISSION"
    | "TRANSPORT"
    | "HOSTEL"
    | "LAB"
    | "LIBRARY"
    | "EXAM"
    | "EXAMINATION"
    | "MISCELLANEOUS";
  isRefundable?: boolean;
}

export interface ComprehensiveOnboardPayload {
  academicYearLabel: string;
  startDate: string;
  endDate: string;
  schoolName: string;
  board: "CBSE" | "ICSE" | "STATE_BOARD" | "IGCSE" | "IB";
  stateCode?: string | undefined;
  selectedStreams?: string[] | undefined;
  attendanceModesByWing?:
    | Record<
        "NURSERY_UKG" | "CLASS_1_5" | "CLASS_6_8" | "CLASS_9_10" | "CLASS_11_12",
        "ONCE_DAILY" | "EVERY_PERIOD"
      >
    | undefined;
  udiseCode: string;
  address: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  email: string;
  principalName?: string;
  currencySymbol?: string;
  classesSetup: ClassSetupItem[];
  subjectsSetup: SubjectSetupItem[];
  feeHeadsSetup: FeeHeadSetupItem[];
  gradingScale?: "CBSE_9_POINT" | "PERCENTAGE" | "GPA";
  loadExamDefaults?: boolean;
  adminName: string;
  adminEmail: string;
  adminPassword: string;
}

export type OnboardSchoolPayload = ComprehensiveOnboardPayload;

export async function registerSchoolTenant(payload: ComprehensiveOnboardPayload) {
  return await serverTrpcMutation<{
    success: boolean;
    message: string;
    schoolId?: string;
    adminEmail?: string;
    examSeedResult?: {
      insertedExamTypes: number;
      insertedGradeRules: number;
      insertedCocurricular: number;
      skipped: number;
    };
  }>("account.registerSchoolTenant", payload);
}
