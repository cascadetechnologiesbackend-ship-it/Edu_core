"use server";

import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function claimParentAccountAction(data: {
  token: string;
  newPassword: string;
  confirmPassword: string;
}) {
  return await serverTrpcMutation<{
    success: boolean;
    email?: string;
    userId?: string;
    message: string;
  }>("account.claimParentAccount", data);
}

export async function claimStudentAccountAction(data: {
  admissionNumber: string;
  dateOfBirth: string;
  token: string;
  newPassword: string;
  confirmPassword: string;
}) {
  return await serverTrpcMutation<{
    success: boolean;
    userId?: string;
    email?: string;
    message: string;
  }>("account.claimStudentAccount", data);
}
