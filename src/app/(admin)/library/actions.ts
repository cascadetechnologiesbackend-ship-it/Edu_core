"use server";

import { serverTrpcMutation } from "@/lib/serverApiClient";

export async function saveBook(data: {
  title: string;
  author: string;
  publisher?: string;
  edition?: string;
  subject?: string;
  category?: string;
  rackLocation?: string;
  copiesCount: number;
}) {
  return await serverTrpcMutation<{
    success: boolean;
    bookId?: string;
    message?: string;
  }>("library.saveBook", data);
}

export async function registerLibraryMember(data: {
  memberType: "STUDENT" | "STAFF";
  memberRefId: string;
  memberCardNumber: string;
  maxBooksAllowed: number;
  loanPeriodDays: number;
}) {
  return await serverTrpcMutation<{
    success: boolean;
    memberId?: string;
    message?: string;
  }>("library.registerMember", data);
}

export async function issueBook(data: {
  barcodeNumber: string;
  memberCardNumber: string;
}) {
  return await serverTrpcMutation<{
    success: boolean;
    issueId?: string;
    message?: string;
  }>("library.issueBook", data);
}

export async function returnBook(data: {
  issueId: string;
  fineAmount?: number;
  condition?: string;
}) {
  return await serverTrpcMutation<{
    success: boolean;
    message?: string;
  }>("library.returnBook", data);
}

export async function settleFine(data: {
  fineId: string;
  settlementType: "COLLECTED" | "WAIVED";
  reason?: string;
}) {
  return await serverTrpcMutation<{
    success: boolean;
    message?: string;
  }>("library.settleFine", data);
}
