import { trpcMutation } from "@/lib/apiClient";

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
    const res = await trpcMutation<any>("studentExit.initiateExit", input);
    return {
      success: true as const,
      exitRequestId: res.exitRequest.id,
      outstandingFeesPaise: String(res.outstandingFeesPaise ?? "0"),
    };
  } catch (err) {
    return {
      success: false as const,
      error: err instanceof Error ? err.message : "Unable to initiate exit",
    };
  }
}

export async function checkExitAction(_studentId: string, exitRequestId: string) {
  try {
    await trpcMutation("studentExit.checkExit", { exitRequestId });
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error
          ? err.message
          : "Unable to verify exit clearance",
    };
  }
}

export async function issueTcAction(
  _studentId: string,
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
    const tc = await trpcMutation<any>("studentExit.issueTc", input);
    return { success: true as const, tcNumber: tc.tcNumber, tcId: tc.id };
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error
          ? err.message
          : "Unable to issue Transfer Certificate",
    };
  }
}

export async function issueDuplicateTcAction(
  _studentId: string,
  originalTcId: string,
  reason: string,
) {
  try {
    const dup = await trpcMutation<any>("studentExit.issueDuplicateTc", {
      originalTcId,
      reason,
    });
    return { success: true as const, tcNumber: dup.tcNumber };
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error ? err.message : "Unable to issue Duplicate TC",
    };
  }
}

export async function revokeTcAction(
  _studentId: string,
  tcId: string,
  reason: string,
) {
  try {
    await trpcMutation("studentExit.revokeTc", { tcId, reason });
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error
          ? err.message
          : "Unable to revoke Transfer Certificate",
    };
  }
}

export async function markUdiseDropboxReleasedAction(
  tcId: string,
  released: boolean,
) {
  try {
    await trpcMutation("studentExit.markUdiseDropboxReleased", {
      tcId,
      released,
    });
    return { success: true as const };
  } catch (err) {
    return {
      success: false as const,
      error:
        err instanceof Error
          ? err.message
          : "Unable to update UDISE+ Dropbox release status",
    };
  }
}
