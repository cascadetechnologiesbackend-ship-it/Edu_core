"use server";

import { db, withTenant } from "@/db";
import {
  admissionApplications,
  admissionWorkflowSteps,
  admissionDocuments,
  auditLogs,
} from "@/db/schema";
import { eq, and } from "drizzle-orm";
import crypto from "crypto";
import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { StudentLifecycleEngine } from "@schoolmitra/backend/lib/studentLifecycleEngine";
import { WaitlistService } from "@schoolmitra/backend/lib/waitlistService";
import { validateAdmissionTransition } from "@schoolmitra/validators";
import { getClientRequestContext } from "@/lib/requestContext";

function safeRevalidate(path: string) {
  try {
    revalidatePath(path);
  } catch { }
}

export interface EnrollApplicantOptions {
  classId?: string;
  sectionId?: string;
  joiningDate?: string;
  allowPrincipalDropboxOverride?: boolean;
}

/**
 * Authoritative, atomic enrollment action.
 * Thin server-action wrapper delegating to StudentLifecycleEngine.
 */
export async function enrollApplicant(
  applicationId: string,
  options: EnrollApplicantOptions,
) {
  const ctx = await requireAuth([
    "SUPER_ADMIN",
    "SCHOOL_ADMIN",
    "PRINCIPAL",
  ] as const);
  const school = await requireSchool(ctx);
  const clientContext = getClientRequestContext();

  const result = await StudentLifecycleEngine.enrollApplicant({
    schoolId: school.id,
    applicationId,
    ...(options.classId ? { classId: options.classId } : {}),
    ...(options.sectionId ? { sectionId: options.sectionId } : {}),
    ...(options.joiningDate ? { joiningDate: options.joiningDate } : {}),
    ...(options.allowPrincipalDropboxOverride
      ? { allowPrincipalDropboxOverride: true }
      : {}),
    performedByUserId: ctx.userId,
    performedByUserEmail: ctx.email,
    performedByUserRole: ctx.role,
    requestIp: clientContext.ipAddress,
    userAgent: clientContext.userAgent,
  });

  safeRevalidate(`/admissions`);
  safeRevalidate(`/admissions/${applicationId}`);
  safeRevalidate(`/students`);
  safeRevalidate(`/students/${result.studentId}`);

  // Provision parent portal account (default password = mobile) & send welcome via WhatsApp/SMS
  let welcomeDelivery: Awaited<ReturnType<typeof import("../../../../../../backend/src/lib/notifications").sendParentWelcomeNotification>> | undefined;
  try {
    const appData = await withTenant(school.id, async (tx) => {
      return tx.query.admissionApplications.findFirst({
        where: and(
          eq(admissionApplications.id, applicationId),
          eq(admissionApplications.schoolId, school.id),
        ),
      });
    });

    if (appData?.primaryContactMobileEncrypted) {
      const { decryptData, encryptData } = await import("@/lib/encryption");
      const { sendParentWelcomeNotification } = await import("../../../../../../backend/src/lib/notifications");
      const bcrypt = await import("bcryptjs");
      const { users, roles, userRoles } = await import("@/db/schema/core");

      const parentMobile = (decryptData(appData.primaryContactMobileEncrypted) || "").trim();
      const parentName = appData.fatherNameEncrypted
        ? decryptData(appData.fatherNameEncrypted) || undefined
        : undefined;
      const studentName = decryptData(appData.applicantNameEncrypted) || "Student";
      const parentEmail = (
        (appData.primaryContactEmailEncrypted
          ? decryptData(appData.primaryContactEmailEncrypted)
          : "") || `${parentMobile.replace(/\D/g, "")}@parent.schoolmitra.local`
      )
        .trim()
        .toLowerCase();

      if (parentMobile) {
        await withTenant(school.id, async (tx) => {
          let user = await tx.query.users.findFirst({
            where: and(eq(users.schoolId, school.id), eq(users.email, parentEmail)),
          });
          if (!user) {
            const passwordHash = await bcrypt.hash(parentMobile, 12);
            const [createdUser] = await tx
              .insert(users)
              .values({
                schoolId: school.id,
                email: parentEmail,
                mobileEncrypted: encryptData(parentMobile),
                passwordHash,
                mustChangePassword: true,
                isActive: true,
              })
              .returning();
            user = createdUser;
          }
          if (user) {
            const parentRole = await tx.query.roles.findFirst({
              where: eq(roles.name, "PARENT"),
            });
            if (parentRole) {
              const existingRole = await tx.query.userRoles.findFirst({
                where: and(
                  eq(userRoles.userId, user.id),
                  eq(userRoles.roleId, parentRole.id),
                ),
              });
              if (!existingRole) {
                await tx.insert(userRoles).values({
                  userId: user.id,
                  roleId: parentRole.id,
                  schoolId: school.id,
                });
              }
            }
          }
        });

        const portalUrl = `${process.env.NEXTAUTH_URL || "http://localhost:3002"}/portal`;
        welcomeDelivery = await sendParentWelcomeNotification({
          parentEmail,
          parentMobile,
          ...(parentName ? { parentName } : {}),
          studentName,
          admissionNumber: result.admissionNumber,
          portalUrl,
          defaultPassword: parentMobile,
        });
      }
    }
  } catch (err) {
    console.error("[enrollApplicant] Parent welcome notification failed (non-blocking):", err);
  }

  return {
    success: true as const,
    studentId: result.studentId,
    admissionNumber: result.admissionNumber,
    alreadyEnrolled: result.alreadyEnrolled,
    capacityWarning: result.capacityWarning,
    welcomeDelivery,
  };
}

/**
 * Updates application status through the admissions funnel.
 * Enforces server-side transition legality via the Admissions State Machine.
 * If status is ENROLLED, options with classId and sectionId must be provided.
 */
export async function updateApplicationStatus(
  applicationId: string,
  newStatus: string,
  options?: EnrollApplicantOptions,
) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);

    const result = await withTenant(school.id, async (tx) => {
      const application = await tx.query.admissionApplications.findFirst({
        where: and(
          eq(admissionApplications.id, applicationId),
          eq(admissionApplications.schoolId, school.id),
        ),
        with: {
          workflowSteps: true,
        },
      });

      if (!application) {
        return { success: false as const, message: "Application not found" };
      }

      if (newStatus === "ENROLLED") {
        return { delegateEnroll: true as const };
      }

      // Validate transition via canonical Admissions State Machine
      const transitionCheck = validateAdmissionTransition(
        application.status,
        newStatus,
      );
      if (!transitionCheck.valid) {
        return {
          success: false as const,
          message: transitionCheck.error.message,
        };
      }

      // Insert Workflow Step
      const nextStepNumber = (application.workflowSteps?.length || 0) + 1;
      await tx.insert(admissionWorkflowSteps).values({
        applicationId: application.id,
        schoolId: school.id,
        stepNumber: nextStepNumber,
        stepName: transitionCheck.targetStatus,
        status: "COMPLETED",
        completedAt: new Date(),
        completedById: ctx.userId,
        notes: `Status changed to ${transitionCheck.targetStatus}`,
      });

      // Update Application Status
      await tx
        .update(admissionApplications)
        .set({
          status: transitionCheck.targetStatus,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(admissionApplications.id, applicationId),
            eq(admissionApplications.schoolId, school.id),
          ),
        );

      return { success: true as const };
    });

    if ("delegateEnroll" in result && result.delegateEnroll) {
      return await enrollApplicant(applicationId, {
        ...(options?.classId ? { classId: options.classId } : {}),
        ...(options?.sectionId ? { sectionId: options.sectionId } : {}),
        ...(options?.joiningDate ? { joiningDate: options.joiningDate } : {}),
        ...(options?.allowPrincipalDropboxOverride
          ? { allowPrincipalDropboxOverride: true }
          : {}),
      });
    }

    if (!result.success) {
      return result;
    }

    safeRevalidate(`/admissions/${applicationId}`);
    safeRevalidate(`/admissions`);
    return { success: true as const };
  } catch (error: any) {
    if (
      error?.code === "TC_NOT_VERIFIED" ||
      error?.code === "SDMS_DROPBOX_PENDING" ||
      error?.code === "INVALID_JOINING_DATE"
    ) {
      return {
        success: false as const,
        errorCode: String(error.code),
        message: error.message || "Mid-year enrollment check failed.",
      };
    }
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(`[updateApplicationStatus] traceId=${traceId}`, error);
    return {
      success: false as const,
      errorCode: "INTERNAL_ERROR",
      message: `Unable to update admission status (ref: ${traceId})`,
    };
  }
}

/**
 * Verify an admission document. Sets isVerified=true, verifiedById, verifiedAt,
 * and records an immutable WRITE entry in auditLogs.
 */
export async function verifyAdmissionDocument(documentId: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const clientContext = getClientRequestContext();

    const doc = await withTenant(school.id, async (tx) => {
      const found = await tx.query.admissionDocuments.findFirst({
        where: and(
          eq(admissionDocuments.id, documentId),
          eq(admissionDocuments.schoolId, school.id),
        ),
      });

      if (!found) return null;

      const now = new Date();
      await tx
        .update(admissionDocuments)
        .set({
          isVerified: true,
          verifiedById: ctx.userId,
          verifiedAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(admissionDocuments.id, documentId),
            eq(admissionDocuments.schoolId, school.id),
          ),
        );

      return found;
    });

    if (!doc) {
      return { success: false, message: "Document not found" };
    }

    const { insertTenantAuditLogSafely } = await import("@/lib/auditLogger");
    await insertTenantAuditLogSafely({
      schoolId: school.id,
      userId: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      action: "WRITE",
      tableName: "admission_documents",
      recordId: documentId,
      ipAddress: clientContext.ipAddress || "127.0.0.1",
      userAgent: clientContext.userAgent || "ServerAction/VerifyAdmissionDocument",
      metadata: {
        event: "DOCUMENT_VERIFIED",
        applicationId: doc.applicationId,
        documentType: doc.documentType,
        fileName: doc.originalFileName,
      },
    });

    safeRevalidate(`/admissions/${doc.applicationId}`);
    return { success: true as const };
  } catch (error: any) {
    console.error("Failed to verify admission document:", error);
    return { success: false, message: error?.message || "Verification failed" };
  }
}

/**
 * Reject an admission document. Sets isVerified=false, clears verification metadata,
 * and records an immutable WRITE entry in auditLogs with rejection reason.
 */
export async function rejectAdmissionDocument(
  documentId: string,
  rejectionReason?: string,
) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const school = await requireSchool(ctx);
    const clientContext = getClientRequestContext();

    const doc = await withTenant(school.id, async (tx) => {
      const found = await tx.query.admissionDocuments.findFirst({
        where: and(
          eq(admissionDocuments.id, documentId),
          eq(admissionDocuments.schoolId, school.id),
        ),
      });

      if (!found) return null;

      const now = new Date();
      await tx
        .update(admissionDocuments)
        .set({
          isVerified: false,
          verifiedById: null,
          verifiedAt: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(admissionDocuments.id, documentId),
            eq(admissionDocuments.schoolId, school.id),
          ),
        );

      return found;
    });

    if (!doc) {
      return { success: false, message: "Document not found" };
    }

    const { insertTenantAuditLogSafely } = await import("@/lib/auditLogger");
    await insertTenantAuditLogSafely({
      schoolId: school.id,
      userId: ctx.userId,
      userEmail: ctx.email,
      userRole: ctx.role,
      action: "WRITE",
      tableName: "admission_documents",
      recordId: documentId,
      ipAddress: clientContext.ipAddress || "127.0.0.1",
      userAgent: clientContext.userAgent || "ServerAction/RejectAdmissionDocument",
      metadata: {
        event: "DOCUMENT_REJECTED",
        reason: rejectionReason || "Rejected by administrator",
        applicationId: doc.applicationId,
        documentType: doc.documentType,
        fileName: doc.originalFileName,
      },
    });

    safeRevalidate(`/admissions/${doc.applicationId}`);
    return { success: true as const };
  } catch (error: any) {
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(`[rejectAdmissionDocument] traceId=${traceId}`, error);
    return { success: false, message: `Rejection failed (ref: ${traceId})` };
  }
}

export async function confirmParentNotificationAction(applicationId: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const access = assertRouteAccess(ctx.role, "/admissions", {
      id: ctx.userId,
      email: ctx.email,
    });
    if (!access.allowed) {
      return { success: false as const, message: "Unauthorized" };
    }
    const school = await requireSchool(ctx);
    const clientContext = getClientRequestContext();

    const result = await StudentLifecycleEngine.confirmParentNotification(
      school.id,
      applicationId,
      {
        userId: ctx.userId,
        email: ctx.email,
        role: ctx.role,
      },
      {
        ipAddress: clientContext.ipAddress,
        userAgent: clientContext.userAgent,
      },
    );

    safeRevalidate(`/admissions/${applicationId}`);
    safeRevalidate(`/admissions/${applicationId}/verification`);
    return {
      success: true as const,
      confirmedAt: result.confirmedAt,
      notificationDelivery: result.notificationDelivery,
    };
  } catch (err) {
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(`[confirmParentNotificationAction] traceId=${traceId}`, err);
    return {
      success: false as const,
      message: `Failed to confirm parent notification (ref: ${traceId})`,
    };
  }
}

export async function addToWaitlistAction(applicationId: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const access = assertRouteAccess(ctx.role, "/admissions", {
      id: ctx.userId,
      email: ctx.email,
    });
    if (!access.allowed) {
      return { success: false as const, message: "Unauthorized" };
    }
    const school = await requireSchool(ctx);
    const clientContext = getClientRequestContext();

    const result = await WaitlistService.addToWaitlist(
      school.id,
      applicationId,
      {
        userId: ctx.userId,
        email: ctx.email,
        role: ctx.role,
      },
      {
        ipAddress: clientContext.ipAddress,
        userAgent: clientContext.userAgent,
      },
    );

    if (!result.success) {
      return { success: false as const, message: result.error };
    }

    safeRevalidate(`/admissions/waitlist`);
    safeRevalidate(`/admissions/${applicationId}`);
    return {
      success: true as const,
      waitlistId: result.waitlistId,
      rank: result.rank,
    };
  } catch (err) {
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(`[addToWaitlistAction] traceId=${traceId}`, err);
    return {
      success: false as const,
      message: `Failed to add application to waitlist (ref: ${traceId})`,
    };
  }
}

export async function offerWaitlistSeatAction(waitlistId: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const access = assertRouteAccess(ctx.role, "/admissions", {
      id: ctx.userId,
      email: ctx.email,
    });
    if (!access.allowed) {
      return { success: false as const, message: "Unauthorized" };
    }
    const school = await requireSchool(ctx);
    const clientContext = getClientRequestContext();

    const result = await WaitlistService.offerWaitlistSeat(
      school.id,
      waitlistId,
      {
        userId: ctx.userId,
        email: ctx.email,
        role: ctx.role,
      },
      {
        ipAddress: clientContext.ipAddress,
        userAgent: clientContext.userAgent,
      },
    );

    if (!result.success) {
      return { success: false as const, message: result.error };
    }

    safeRevalidate(`/admissions/waitlist`);
    safeRevalidate(`/admissions/${result.applicationId}`);
    return {
      success: true as const,
      offerExpiresAt: result.offerExpiresAt,
      seatAvailabilityWarning: result.seatAvailabilityWarning,
    };
  } catch (err) {
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(`[offerWaitlistSeatAction] traceId=${traceId}`, err);
    return {
      success: false as const,
      message: `Failed to offer waitlist seat (ref: ${traceId})`,
    };
  }
}

export async function expireWaitlistOfferAction(waitlistId: string) {
  try {
    const ctx = await requireAuth([
      "SUPER_ADMIN",
      "SCHOOL_ADMIN",
      "PRINCIPAL",
    ] as const);
    const access = assertRouteAccess(ctx.role, "/admissions", {
      id: ctx.userId,
      email: ctx.email,
    });
    if (!access.allowed) {
      return { success: false as const, message: "Unauthorized" };
    }
    const school = await requireSchool(ctx);
    const clientContext = getClientRequestContext();

    const result = await WaitlistService.expireWaitlistOffer(
      school.id,
      waitlistId,
      {
        userId: ctx.userId,
        email: ctx.email,
        role: ctx.role,
      },
      {
        ipAddress: clientContext.ipAddress,
        userAgent: clientContext.userAgent,
      },
    );

    if (!result.success) {
      return { success: false as const, message: result.error };
    }

    safeRevalidate(`/admissions/waitlist`);
    return { success: true as const, expired: result.expired };
  } catch (err) {
    const traceId = crypto.randomUUID().slice(0, 8);
    console.error(`[expireWaitlistOfferAction] traceId=${traceId}`, err);
    return {
      success: false as const,
      message: `Failed to expire waitlist offer (ref: ${traceId})`,
    };
  }
}
