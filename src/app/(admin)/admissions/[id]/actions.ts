import { trpcMutation } from "@/lib/apiClient";

export interface EnrollApplicantOptions {
  classId?: string;
  sectionId?: string;
  joiningDate?: string;
  allowPrincipalDropboxOverride?: boolean;
}

export async function enrollApplicant(
  applicationId: string,
  options: EnrollApplicantOptions,
) {
  return await trpcMutation<any>("admissions.enrollApplicant", {
    applicationId,
    options,
  });
}

export async function updateApplicationStatus(
  applicationId: string,
  newStatus: string,
  options?: EnrollApplicantOptions,
) {
  try {
    return await trpcMutation<any>("admissions.updateStatus", {
      applicationId,
      newStatus,
      ...(options ? { options } : {}),
    });
  } catch (err: any) {
    return {
      success: false as const,
      errorCode: "INTERNAL_ERROR",
      message: err?.message || "Unable to update admission status",
    };
  }
}

export async function verifyAdmissionDocument(documentId: string) {
  try {
    return await trpcMutation<any>("admissions.verifyDocument", { documentId });
  } catch (err: any) {
    return { success: false, message: err?.message || "Verification failed" };
  }
}

export async function rejectAdmissionDocument(
  documentId: string,
  rejectionReason?: string,
) {
  try {
    return await trpcMutation<any>("admissions.rejectDocument", {
      documentId,
      ...(rejectionReason ? { rejectionReason } : {}),
    });
  } catch (err: any) {
    return { success: false, message: err?.message || "Rejection failed" };
  }
}

export async function confirmParentNotificationAction(applicationId: string) {
  try {
    const res = await trpcMutation<any>(
      "admissions.confirmParentNotification",
      { applicationId },
    );
    return {
      success: true as const,
      confirmedAt: res.confirmedAt,
      notificationDelivery: res.notificationDelivery,
    };
  } catch (err: any) {
    return {
      success: false as const,
      message: err?.message || "Failed to confirm parent notification",
    };
  }
}

export async function addToWaitlistAction(applicationId: string) {
  try {
    const res = await trpcMutation<any>("admissions.addToWaitlist", {
      applicationId,
    });
    return {
      success: true as const,
      waitlistId: res.waitlistId,
      rank: res.rank,
    };
  } catch (err: any) {
    return {
      success: false as const,
      message: err?.message || "Failed to add application to waitlist",
    };
  }
}

export async function offerWaitlistSeatAction(waitlistId: string) {
  try {
    const res = await trpcMutation<any>("admissions.offerWaitlistSeat", {
      waitlistId,
    });
    return {
      success: true as const,
      offerExpiresAt: res.offerExpiresAt,
      seatAvailabilityWarning: res.seatAvailabilityWarning,
    };
  } catch (err: any) {
    return {
      success: false as const,
      message: err?.message || "Failed to offer waitlist seat",
    };
  }
}

export async function expireWaitlistOfferAction(waitlistId: string) {
  try {
    const res = await trpcMutation<any>("admissions.expireWaitlistOffer", {
      waitlistId,
    });
    return { success: true as const, expired: res.expired };
  } catch (err: any) {
    return {
      success: false as const,
      message: err?.message || "Failed to expire waitlist offer",
    };
  }
}
