import { withTenant } from "@schoolmitra/database";
import { admissionApplications, auditLogs } from "@schoolmitra/database/schema";
import { and, eq } from "drizzle-orm";
import { sanitizeForSpreadsheet } from "./exportService";
import { decryptData } from "@/lib/encryption";

function safeDecrypt(v: string | null | undefined): string {
  if (!v) return "";
  try {
    return decryptData(v) || "";
  } catch {
    return "";
  }
}

export async function verifyRteApplication(
  schoolId: string,
  input: {
    applicationId: string;
    rteCategory?: string | null | undefined;
    rteDocumentVerified: boolean;
    rteVerificationStatus: "PENDING" | "VERIFIED" | "REJECTED";
  },
  actor: { userId: string; email: string; role: string },
) {
  return withTenant(schoolId, async (tx) => {
    const [updated] = await tx
      .update(admissionApplications)
      .set({
        rteCategory: input.rteCategory ?? null,
        rteDocumentVerified: input.rteDocumentVerified,
        rteVerificationStatus: input.rteVerificationStatus,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(admissionApplications.id, input.applicationId),
          eq(admissionApplications.schoolId, schoolId),
        ),
      )
      .returning();
    if (!updated) throw new Error("Application not found.");

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "admission_applications",
      recordId: input.applicationId,
      purposeId: "wp13_rte_verification",
      ipAddress: "0.0.0.0",
      userAgent: "RteComplianceService",
      metadata: {
        rteVerificationStatus: input.rteVerificationStatus,
        rteDocumentVerified: input.rteDocumentVerified,
      },
    });

    return updated;
  });
}

export async function exportRteComplianceCsv(schoolId: string): Promise<string> {
  return withTenant(schoolId, async (tx) => {
    const rteApps = await tx.query.admissionApplications.findMany({
      where: and(
        eq(admissionApplications.schoolId, schoolId),
        eq(admissionApplications.isRteApplicant, true),
      ),
    });

    const header = [
      "Application No",
      "Applicant Name",
      "Grade",
      "RTE Category",
      "Document Verified",
      "Verification Status",
      "Application Status",
    ].join(",");

    const lines = rteApps.map((app) =>
      [
        sanitizeForSpreadsheet(app.applicationNumber),
        sanitizeForSpreadsheet(safeDecrypt(app.applicantNameEncrypted)),
        sanitizeForSpreadsheet(app.gradeAppliedFor),
        sanitizeForSpreadsheet(app.rteCategory || "EWS/DG"),
        app.rteDocumentVerified ? "YES" : "NO",
        sanitizeForSpreadsheet(app.rteVerificationStatus),
        sanitizeForSpreadsheet(app.status),
      ]
        .map((c) => `"${String(c).replace(/"/g, '""')}"`)
        .join(","),
    );

    return [header, ...lines].join("\n");
  });
}
