"use server";

import { serverTrpcQuery } from "@/lib/serverApiClient";

export type WorkflowType =
  | "leave"
  | "fee_query"
  | "stop_change"
  | "document"
  | "profile"
  | "ptm";

export type StatusCategory = "PENDING" | "APPROVED" | "REJECTED";

export interface UnifiedWorkflowItem {
  id: string;
  type: WorkflowType;
  typeName: string;
  studentId: string;
  studentName: string;
  title: string;
  description: string;
  status: string;
  statusCategory: StatusCategory;
  note?: string | null | undefined;
  createdAt: string;
  actionLabel?: string | undefined;
  actionHref?: string | undefined;
}

export interface UnifiedWorkflowsResult {
  success: boolean;
  items: UnifiedWorkflowItem[];
  wards: Array<{ id: string; name: string }>;
  error?: string | undefined;
}

export async function getUnifiedParentWorkflows(
  filterStudentId?: string,
): Promise<UnifiedWorkflowsResult> {
  return await serverTrpcQuery<UnifiedWorkflowsResult>(
    "parent.getUnifiedWorkflows",
    filterStudentId !== undefined ? { filterStudentId } : undefined,
  );
}
