"use server";

import crypto from "crypto";
import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getClientRequestContext } from "@/lib/requestContext";
import {
  verifyApplicationTransferCertificate,
  type VerifyTcResult,
} from "@/lib/midYearTransferService";

export async function verifyTransferCertificateAction(input: {
  applicationId: string;
  action: "VERIFY" | "REQUEST_CORRECTION" | "UPDATE_DROPBOX";
  previousTcVerificationMethod?:
    | "UNVERIFIED"
    | "SCHOOL_WEBSITE_PORTAL"
    | "QR_VERIFIED"
    | "BOARD_COUNTERSIGNED"
    | "MANUAL_OVERRIDE"
    | undefined;
  previousTcPortalUrl?: string | null | undefined;
  sdmsDropboxStatus?:
    | "NOT_REQUIRED"
    | "PENDING_PREVIOUS_SCHOOL_RELEASE"
    | "READY_TO_IMPORT"
    | "IMPORTED"
    | "BLOCK_MIS_ESCALATED"
    | undefined;
  reason?: string | undefined;
  allowPrincipalOverride?: boolean | undefined;
}): Promise<
  VerifyTcResult | { success: false; errorCode: "INTERNAL_ERROR"; error: string }
> {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const access = assertRouteAccess(
      ctx.role,
      `/admissions/${input.applicationId}/tc-verification`,
      { id: ctx.userId, email: ctx.email },
    );
    if (!access.allowed) {
      return {
        success: false,
        errorCode: "FORBIDDEN",
        error: "You are not authorized to verify Transfer Certificates.",
      };
    }

    const school = await requireSchool(ctx);
    const reqCtx = getClientRequestContext();

    const result = await verifyApplicationTransferCertificate(
      school.id,
      input,
      {
        userId: ctx.userId,
        email: ctx.email,
        role: ctx.role,
      },
      {
        ipAddress: reqCtx.ipAddress,
        userAgent: reqCtx.userAgent,
      },
    );

    if (result.success) {
      revalidatePath("/admissions");
      revalidatePath(`/admissions/${input.applicationId}`);
      revalidatePath(`/admissions/${input.applicationId}/tc-verification`);
    }

    return result;
  } catch (err) {
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(`[verifyTransferCertificateAction] traceId=${traceId}`, err);
    return {
      success: false,
      errorCode: "INTERNAL_ERROR",
      error: `Unable to update TC verification right now (ref: ${traceId}).`,
    };
  }
}
