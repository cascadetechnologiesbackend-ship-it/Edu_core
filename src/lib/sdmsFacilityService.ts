import { withTenant } from "@schoolmitra/database";
import { auditLogs, studentSdmsFacilities } from "@schoolmitra/database/schema";
import { and, eq } from "drizzle-orm";

const SDMS_FACILITY_ALLOWED_ROLES = new Set([
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "SUPER_ADMIN",
]);

function assertSdmsFacilityAccess(role: string): void {
  if (!SDMS_FACILITY_ALLOWED_ROLES.has(role)) {
    throw new Error(
      "FORBIDDEN: CWSN screening and SDMS facility records are restricted to SCHOOL_ADMIN, PRINCIPAL, or SUPER_ADMIN.",
    );
  }
}

export async function getStudentSdmsFacility(
  schoolId: string,
  studentId: string,
  actor: { userId: string; email: string; role: string },
) {
  assertSdmsFacilityAccess(actor.role);

  return withTenant(schoolId, async (tx) => {
    const row = await tx.query.studentSdmsFacilities.findFirst({
      where: and(
        eq(studentSdmsFacilities.schoolId, schoolId),
        eq(studentSdmsFacilities.studentId, studentId),
      ),
    });

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "READ",
      tableName: "student_sdms_facilities",
      recordId: row?.id || studentId,
      purposeId: "dpdp_cwsn_facility_read",
      ipAddress: "0.0.0.0",
      userAgent: "SdmsFacilityService",
      metadata: { studentId },
    });

    return row ?? null;
  });
}

export async function upsertStudentSdmsFacility(
  schoolId: string,
  input: {
    studentId: string;
    cwsnImpairmentCode?: string | null | undefined;
    disabilityPercentage?: number | null | undefined;
    sldScreened?: boolean | undefined;
    asdScreened?: boolean | undefined;
    adhdScreened?: boolean | undefined;
    giftedIdentified?: boolean | undefined;
    nccScoutParticipated?: boolean | undefined;
    vocationalTradeSector?: string | null | undefined;
    vocationalJobRole?: string | null | undefined;
  },
  actor: { userId: string; email: string; role: string },
) {
  assertSdmsFacilityAccess(actor.role);

  if (
    input.disabilityPercentage !== undefined &&
    input.disabilityPercentage !== null &&
    (input.disabilityPercentage < 0 || input.disabilityPercentage > 100)
  ) {
    throw new Error("Disability percentage must be between 0 and 100.");
  }

  return withTenant(schoolId, async (tx) => {
    const now = new Date();
    const existing = await tx.query.studentSdmsFacilities.findFirst({
      where: and(
        eq(studentSdmsFacilities.schoolId, schoolId),
        eq(studentSdmsFacilities.studentId, input.studentId),
      ),
    });

    let saved;
    if (existing) {
      const [updated] = await tx
        .update(studentSdmsFacilities)
        .set({
          cwsnImpairmentCode: input.cwsnImpairmentCode ?? null,
          disabilityPercentage: input.disabilityPercentage ?? null,
          sldScreened: input.sldScreened ?? false,
          asdScreened: input.asdScreened ?? false,
          adhdScreened: input.adhdScreened ?? false,
          giftedIdentified: input.giftedIdentified ?? false,
          nccScoutParticipated: input.nccScoutParticipated ?? false,
          vocationalTradeSector: input.vocationalTradeSector ?? null,
          vocationalJobRole: input.vocationalJobRole ?? null,
          updatedAt: now,
        })
        .where(
          and(
            eq(studentSdmsFacilities.id, existing.id),
            eq(studentSdmsFacilities.schoolId, schoolId),
          ),
        )
        .returning();
      saved = updated;
    } else {
      const [created] = await tx
        .insert(studentSdmsFacilities)
        .values({
          schoolId,
          studentId: input.studentId,
          cwsnImpairmentCode: input.cwsnImpairmentCode ?? null,
          disabilityPercentage: input.disabilityPercentage ?? null,
          sldScreened: input.sldScreened ?? false,
          asdScreened: input.asdScreened ?? false,
          adhdScreened: input.adhdScreened ?? false,
          giftedIdentified: input.giftedIdentified ?? false,
          nccScoutParticipated: input.nccScoutParticipated ?? false,
          vocationalTradeSector: input.vocationalTradeSector ?? null,
          vocationalJobRole: input.vocationalJobRole ?? null,
        })
        .returning();
      saved = created;
    }

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "student_sdms_facilities",
      recordId: saved?.id || input.studentId,
      purposeId: "dpdp_cwsn_facility_write",
      ipAddress: "0.0.0.0",
      userAgent: "SdmsFacilityService",
      metadata: {
        studentId: input.studentId,
        nccScoutParticipated: input.nccScoutParticipated ?? false,
      },
    });

    return saved;
  });
}
