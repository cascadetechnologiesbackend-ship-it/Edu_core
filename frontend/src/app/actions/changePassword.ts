"use server";

import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function forceChangePassword(newPassword: string, confirmPassword: string) {
  return await serverTrpcMutation<{
    success: boolean;
    message: string;
    email?: string;
    redirectUrl?: string;
    requiresTotpPrompt?: boolean;
  }>("account.forceChangePassword", { newPassword, confirmPassword });
}

export async function initiateMyTotpAction() {
  return await serverTrpcMutation<{
    success: boolean;
    message?: string;
    secret?: string;
    qrCodeDataUrl?: string;
    otpauthUrl?: string;
  }>("account.initiateMyTotp");
}

export async function confirmMyTotpAction(code: string) {
  return await serverTrpcMutation<{
    success: boolean;
    message?: string;
    redirectUrl?: string;
  }>("account.confirmMyTotp", { code });
}
