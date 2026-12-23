export interface DryRunPreviewResult {
  canProvision: boolean;
  isAlreadyProvisioned?: boolean;
  schoolId: string;
  schoolName: string;
  blueprintId: string;
  blueprintName?: string;
  error?: string;
  existingCounts?: {
    classes: number;
    subjects: number;
    feeHeads: number;
    departments: number;
    bellSchedulePeriods?: number;
  };
  prospectiveCounts?: {
    classes: number;
    sections: number;
    subjects: number;
    classSubjectMappings: number;
    feeHeads: number;
    departments: number;
    salaryGrades: number;
    holidays: number;
    roles: number;
    bellSchedulePeriods?: number;
  };
  preview?: {
    classes: string[];
    subjects: string[];
    feeHeads: string[];
    salaryGrades: string[];
    holidays: string[];
    bellSchedule?: string[];
  };
}

export interface TopUpResult {
  success: boolean;
  addedCount: number;
  message: string;
}

export interface ProvisionResult {
  success: boolean;
  message: string;
  provisionId?: string;
  alreadyProvisioned?: boolean;
  entityCounts?: Record<string, number>;
}
