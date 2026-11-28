import crypto from "crypto";
import {
  postSystemVoucher,
  type VoucherActor,
  type VoucherLineSpec,
} from "./voucherPostingService";

/**
 * Posts a manual go-live opening balance JOURNAL voucher (sourceType = ADJUSTMENT)
 * strictly through `postSystemVoucher` so debit == credit and OPEN fiscal period checks apply.
 */
export async function postManualOpeningBalance(
  schoolId: string,
  voucherDate: string,
  lines: VoucherLineSpec[],
  actor: VoucherActor,
  narration: string = "Go-live Opening Balance Entry",
  referenceId?: string,
) {
  const sourceId = referenceId || crypto.randomUUID();
  return postSystemVoucher({
    schoolId,
    voucherType: "JOURNAL",
    voucherDate,
    narration,
    sourceType: "ADJUSTMENT",
    sourceId,
    actorUserId: actor.userId,
    lines,
  });
}
