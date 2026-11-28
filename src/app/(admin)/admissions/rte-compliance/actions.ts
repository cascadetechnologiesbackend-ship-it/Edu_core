"use server";

import { revalidatePath } from "next/cache";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { rteVerificationSchema } from "@schoolmitra/validators";
import {
  exportRteComplianceCsv,
  verifyRteApplication,
} from "@schoolmitra/backend/lib/rteComplianceService";

export async function verifyRteApplicationAction(input: {
  applicationId: string;
  rteCategory?: string | null;
  rteDocumentVerified: boolean;
  rteVerificationStatus: "PENDING" | "VERIFIED" | "REJECTED";
}) {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/admissions/rte-compliance", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const parsed = rteVerificationSchema.parse(input);
  const school = await requireSchool(ctx);
  const res = await verifyRteApplication(school.id, parsed, {
    userId: ctx.userId,
    email: ctx.email,
    role: ctx.role,
  });
  revalidatePath("/admissions/rte-compliance");
  return res;
}

export async function exportRteComplianceCsvAction() {
  const ctx = await requireAuth(["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"]);
  const access = assertRouteAccess(ctx.role, "/admissions/rte-compliance", {
    id: ctx.userId,
    email: ctx.email,
  });
  if (!access.allowed) throw new Error("FORBIDDEN");

  const school = await requireSchool(ctx);
  return exportRteComplianceCsv(school.id);
}
