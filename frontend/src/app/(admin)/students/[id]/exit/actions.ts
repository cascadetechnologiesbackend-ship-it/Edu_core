"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getClientRequestContext } from "@/lib/requestContext";
import {
  createExitRequestSchema,
  issueTcSchema,
  issueDuplicateTcSchema,
  revokeTcSchema,
} from "@schoolmitra/validators";
import {
  initiateStudentExit,
  checkStudentExit,
  issueTransferCertificate,
  issueDuplicateTransferCertificate,
  revokeTransferCertificate,
} from "@schoolmitra/backend/lib/studentExitService";

async function getAuthorizedContext(studentId: string) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"] as const);
  const access = assertRouteAccess(ctx.role, `/students/${studentId}/exit`, {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) {
    throw new Error("FORBIDDEN: Access denied.");
  }
  const school = await requireSchool(ctx);
  const reqCtx = getClientRequestContext();
  return {
    schoolId: school.id,
    actor: {
      userId: ctx.userId,
      email: ctx.email || "system@schoolmitra.internal",
      role: ctx.role,
    },
    auditCtx: {
      ipAddress: reqCtx.ipAddress,
      userAgent: reqCtx.userAgent,
    },
  };
}

export async function initiateExitAction(input: {
  studentId: string;
  exitType: "TRANSFER" | "GRADUATION" | "DROPOUT" | "DECEASED" | "EXPULSION";
  effectiveLeavingDate: string;
  reason: string;
  libraryNoc: boolean;
  transportNoc: boolean;
  hostelNoc: boolean;
}) {
  try {
    const parsed = createExitRequestSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false as const, error: parsed.error.issues[0]?.message || "Invalid input" };
    }
    const { schoolId, actor, auditCtx } = await getAuthorizedContext(parsed.data.studentId);
    const res = await initiateStudentExit(schoolId, parsed.data, actor, auditCtx);
    revalidatePath(`/students/${parsed.data.studentId}/exit`);
    revalidatePath(`/students/${parsed.data.studentId}`);
    return {
      success: true as const,
      exitRequestId: res.exitRequest.id,
      outstandingFeesPaise: res.outstandingFeesPaise.toString(),
    };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Unable to initiate exit",
    };
  }
}

export async function checkExitAction(studentId: string, exitRequestId: string) {
  try {
    const { schoolId, actor, auditCtx } = await getAuthorizedContext(studentId);
    await checkStudentExit(schoolId, exitRequestId, actor, auditCtx);
    revalidatePath(`/students/${studentId}/exit`);
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Unable to verify exit clearance",
    };
  }
}

export async function issueTcAction(
  studentId: string,
  input: {
    exitRequestId: string;
    conductGrade: "A" | "B" | "C" | "D";
    promotionStatus: "PROMOTED" | "DETAINED" | "COMPLETING";
    feesPaidUpToDate?: string;
    remarks?: string;
    conductRemarks?: string;
  },
) {
  try {
    const parsed = issueTcSchema.safeParse(input);
    if (!parsed.success) {
      return { success: false as const, error: parsed.error.issues[0]?.message || "Invalid TC input" };
    }
    const { schoolId, actor, auditCtx } = await getAuthorizedContext(studentId);
    const tc = await issueTransferCertificate(schoolId, parsed.data, actor, auditCtx);
    revalidatePath(`/students/${studentId}/exit`);
    revalidatePath(`/students/${studentId}`);
    return { success: true as const, tcNumber: tc.tcNumber, tcId: tc.id };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Unable to issue Transfer Certificate",
    };
  }
}

export async function issueDuplicateTcAction(
  studentId: string,
  originalTcId: string,
  reason: string,
) {
  try {
    const parsed = issueDuplicateTcSchema.safeParse({ originalTcId, reason });
    if (!parsed.success) {
      return { success: false as const, error: parsed.error.issues[0]?.message || "Invalid input" };
    }
    const { schoolId, actor, auditCtx } = await getAuthorizedContext(studentId);
    const dup = await issueDuplicateTransferCertificate(schoolId, parsed.data, actor, auditCtx);
    revalidatePath(`/students/${studentId}/exit`);
    return { success: true as const, tcNumber: dup.tcNumber };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Unable to issue Duplicate TC",
    };
  }
}

export async function revokeTcAction(studentId: string, tcId: string, reason: string) {
  try {
    const parsed = revokeTcSchema.safeParse({ tcId, reason });
    if (!parsed.success) {
      return { success: false as const, error: parsed.error.issues[0]?.message || "Invalid input" };
    }
    const { schoolId, actor, auditCtx } = await getAuthorizedContext(studentId);
    await revokeTransferCertificate(schoolId, parsed.data, actor, auditCtx);
    revalidatePath(`/students/${studentId}/exit`);
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Unable to revoke TC",
    };
  }
}
