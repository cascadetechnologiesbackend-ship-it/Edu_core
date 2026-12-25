import { and, desc, eq, isNull } from "drizzle-orm";
import {
  auditLogs,
  schools,
  staff,
  staffAttendance,
} from "@schoolmitra/database/schema";
import {
  DEFAULT_WING_ATTENDANCE_MODES,
  reviewPunchOverrideSchema,
  staffGeofenceConfigSchema,
  staffGeoPunchSchema,
  type AttendanceMode,
  type AttendancePolicy,
  type AttendanceWingKey,
  type ReviewPunchOverrideInput,
  type StaffGeofenceConfig,
  type StaffGeoPunchInput,
} from "@schoolmitra/validators";
import { withTenant } from "@schoolmitra/database";
import { scanContentForPII } from "../pii/scanEnforcement";

const ADMIN_REVIEW_ROLES = new Set([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "HR_MANAGER",
]);

/** Returns today's calendar date strictly in IST (Asia/Kolkata) as YYYY-MM-DD. */
export function getTodayIstDateString(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** Converts YYYY-MM-DD (IST day) to a canonical UTC midnight Date for DB unique key consistency. */
export function istDateKeyToTimestamp(istDateKey: string): Date {
  return new Date(`${istDateKey}T00:00:00.000Z`);
}

/**
 * Pure Haversine formula returning great-circle distance in meters between
 * two WGS-84 latitude/longitude coordinate pairs.
 */
export function computeHaversineDistanceMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6_371_000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

export function mapGradeLevelToWing(gradeLevel: string | null | undefined): AttendanceWingKey {
  const g = String(gradeLevel || "").toUpperCase();
  if (g === "NURSERY" || g === "LKG" || g === "UKG") return "NURSERY_UKG";
  if (
    g === "CLASS_1" ||
    g === "CLASS_2" ||
    g === "CLASS_3" ||
    g === "CLASS_4" ||
    g === "CLASS_5"
  ) {
    return "CLASS_1_5";
  }
  if (g === "CLASS_6" || g === "CLASS_7" || g === "CLASS_8") return "CLASS_6_8";
  if (g === "CLASS_9" || g === "CLASS_10") return "CLASS_9_10";
  if (g === "CLASS_11" || g === "CLASS_12") return "CLASS_11_12";
  return "CLASS_1_5";
}

export function resolveEffectiveAttendanceMode(
  featureFlags: Record<string, any> | null | undefined,
  gradeLevel: string | null | undefined,
  classId?: string | null,
): AttendanceMode {
  const policy = (featureFlags?.attendancePolicy || {}) as Partial<AttendancePolicy>;
  if (classId && policy.classOverrides?.[classId]) {
    return policy.classOverrides[classId]!;
  }
  const wing = mapGradeLevelToWing(gradeLevel);
  return policy.byWing?.[wing] ?? DEFAULT_WING_ATTENDANCE_MODES[wing];
}

export function parseGeofenceConfig(
  featureFlags: Record<string, any> | null | undefined,
): StaffGeofenceConfig {
  const parsed = staffGeofenceConfigSchema.safeParse(featureFlags?.staffGeofence ?? {});
  return parsed.success
    ? parsed.data
    : {
        enabled: false,
        latitude: null,
        longitude: null,
        radiusMeters: 200,
        maxAccuracyMeters: 150,
        allowOutsideOverride: true,
      };
}

export async function getGeofenceConfigForSchool(schoolId: string) {
  return await withTenant(schoolId, async (tx) => {
    const school = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { featureFlags: true },
    });
    return parseGeofenceConfig(school?.featureFlags as Record<string, any>);
  });
}

export async function updateGeofenceConfigForSchool(
  schoolId: string,
  actor: { userId: string; email: string; role: string },
  rawConfig: StaffGeofenceConfig,
) {
  if (!ADMIN_REVIEW_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Only Admin, Principal, or HR Manager may update geofence settings.");
  }
  const config = staffGeofenceConfigSchema.parse(rawConfig);
  return await withTenant(schoolId, async (tx) => {
    const school = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { featureFlags: true },
    });
    const nextFlags = {
      ...((school?.featureFlags as Record<string, any>) || {}),
      staffGeofence: config,
    };
    await tx
      .update(schools)
      .set({ featureFlags: nextFlags, updatedAt: new Date() })
      .where(eq(schools.id, schoolId));

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "schools",
      recordId: schoolId,
      ipAddress: "system",
      userAgent: "StaffGeofenceService",
      metadata: {
        event: "STAFF_GEOFENCE_UPDATED",
        enabled: config.enabled,
        radiusMeters: config.radiusMeters,
        allowOutsideOverride: config.allowOutsideOverride,
      },
    });
    return config;
  });
}

export async function getMyPunchStatus(
  schoolId: string,
  actor: { userId: string; role: string },
  now: Date = new Date(),
) {
  const istDateKey = getTodayIstDateString(now);
  const attendanceDate = istDateKeyToTimestamp(istDateKey);

  return await withTenant(schoolId, async (tx) => {
    const staffRow = await tx.query.staff.findFirst({
      where: and(
        eq(staff.schoolId, schoolId),
        eq(staff.userId, actor.userId),
        isNull(staff.deletedAt),
      ),
      columns: { id: true, employeeCode: true },
    });

    // Unlinked SCHOOL_ADMIN / owner accounts hide StaffPunchCard cleanly
    if (!staffRow) {
      return {
        staffLinked: false as const,
        istDateKey,
        geofenceEnabled: false,
        radiusMeters: 200,
        allowOutsideOverride: false,
        today: null,
      };
    }

    const school = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { featureFlags: true },
    });
    const geo = parseGeofenceConfig(school?.featureFlags as Record<string, any>);

    const row = await tx.query.staffAttendance.findFirst({
      where: and(
        eq(staffAttendance.schoolId, schoolId),
        eq(staffAttendance.staffId, staffRow.id),
        eq(staffAttendance.attendanceDate, attendanceDate),
      ),
    });

    return {
      staffLinked: true as const,
      istDateKey,
      geofenceEnabled: geo.enabled && geo.latitude != null && geo.longitude != null,
      radiusMeters: geo.radiusMeters,
      allowOutsideOverride: geo.allowOutsideOverride,
      today: row
        ? {
            id: row.id,
            status: row.status,
            clockIn: row.clockIn ? row.clockIn.toISOString() : null,
            clockOut: row.clockOut ? row.clockOut.toISOString() : null,
            clockInDistanceM: row.clockInDistanceM ? Number(row.clockInDistanceM) : null,
            geofenceVerified: row.geofenceVerified,
            clockOutDistanceM: row.clockOutDistanceM ? Number(row.clockOutDistanceM) : null,
            clockOutGeofenceVerified: row.clockOutGeofenceVerified ?? null,
            punchOverrideStatus: row.punchOverrideStatus ?? null,
          }
        : null,
    };
  });
}

export async function submitStaffGeoPunch(
  schoolId: string,
  actor: { userId: string; email: string; role: string },
  rawInput: StaffGeoPunchInput,
  auditCtx?: { ipAddress?: string; userAgent?: string },
  now: Date = new Date(),
) {
  const input = staffGeoPunchSchema.parse(rawInput);

  // Fail-closed DPDP PII scan on outsideReason
  const cleanReason = input.outsideReason?.trim() || "";
  if (cleanReason) {
    const scan = await scanContentForPII({
      schoolId,
      actorUserId: actor.userId,
      surface: "staff_geofence_outside_reason",
      sourceTable: "staff_attendance",
      text: cleanReason,
    });
    if (scan.hasPII || scan.riskLevel === "HIGH" || scan.riskLevel === "CRITICAL") {
      throw new Error(
        "BAD_REQUEST: Do not include phone numbers, Aadhaar, email, or bank details in the punch reason.",
      );
    }
  }

  const istDateKey = getTodayIstDateString(now);
  const attendanceDate = istDateKeyToTimestamp(istDateKey);

  return await withTenant(schoolId, async (tx) => {
    const staffRow = await tx.query.staff.findFirst({
      where: and(
        eq(staff.schoolId, schoolId),
        eq(staff.userId, actor.userId),
        isNull(staff.deletedAt),
      ),
      columns: { id: true },
    });
    if (!staffRow) {
      throw new Error("NOT_FOUND: No active staff record linked to your account.");
    }

    const school = await tx.query.schools.findFirst({
      where: eq(schools.id, schoolId),
      columns: { featureFlags: true },
    });
    const geo = parseGeofenceConfig(school?.featureFlags as Record<string, any>);
    const geoActive = geo.enabled && geo.latitude != null && geo.longitude != null;

    let distanceM: number | null = null;
    let verified = true;

    if (geoActive) {
      if (input.accuracyMeters > geo.maxAccuracyMeters) {
        throw new Error(
          `BAD_REQUEST: GPS accuracy too weak (±${Math.round(input.accuracyMeters)}m). Move near a window or open area and retry.`,
        );
      }
      distanceM = computeHaversineDistanceMeters(
        input.latitude,
        input.longitude,
        geo.latitude!,
        geo.longitude!,
      );
      verified = distanceM <= geo.radiusMeters;
    }

    const existing = await tx.query.staffAttendance.findFirst({
      where: and(
        eq(staffAttendance.schoolId, schoolId),
        eq(staffAttendance.staffId, staffRow.id),
        eq(staffAttendance.attendanceDate, attendanceDate),
      ),
    });

    if (input.action === "CLOCK_IN") {
      if (existing?.clockIn) {
        throw new Error("CONFLICT: You have already punched in today.");
      }

      let overrideStatus: "APPROVED" | "PENDING_REVIEW" = "APPROVED";
      if (!verified) {
        if (!geo.allowOutsideOverride) {
          throw new Error(
            `FORBIDDEN: You are ${Math.round(distanceM || 0)}m outside the school campus boundary (${geo.radiusMeters}m allowed).`,
          );
        }
        if (cleanReason.length < 5) {
          throw new Error(
            `BAD_REQUEST: You are ${Math.round(distanceM || 0)}m outside campus. Provide a brief reason (at least 5 characters) to submit a flagged punch.`,
          );
        }
        overrideStatus = "PENDING_REVIEW";
      }

      const [saved] = await tx
        .insert(staffAttendance)
        .values({
          schoolId,
          staffId: staffRow.id,
          attendanceDate,
          clockIn: now,
          status: "PRESENT",
          clockInLat: input.latitude.toFixed(7),
          clockInLng: input.longitude.toFixed(7),
          clockInDistanceM: distanceM != null ? distanceM.toFixed(2) : null,
          clockInAccuracyM: input.accuracyMeters.toFixed(2),
          geofenceVerified: verified,
          outsideGeofenceReason: !verified ? cleanReason : null,
          punchOverrideStatus: overrideStatus,
        })
        .returning();

      await tx.insert(auditLogs).values({
        schoolId,
        userId: actor.userId,
        userEmail: actor.email,
        userRole: actor.role,
        action: "WRITE",
        tableName: "staff_attendance",
        recordId: saved?.id || staffRow.id,
        ipAddress: auditCtx?.ipAddress || "0.0.0.0",
        userAgent: auditCtx?.userAgent || "StaffPunchPWA",
        metadata: {
          event: "STAFF_GEO_CLOCK_IN",
          istDateKey,
          distanceM,
          geofenceVerified: verified,
          overrideStatus,
        },
      });

      return {
        success: true as const,
        action: "CLOCK_IN" as const,
        istDateKey,
        distanceM,
        geofenceVerified: verified,
        punchOverrideStatus: overrideStatus,
        timestamp: now.toISOString(),
      };
    }

    // CLOCK_OUT strict state transitions
    if (!existing?.clockIn) {
      throw new Error("BAD_REQUEST: You must punch in before punching out.");
    }
    if (existing.clockOut) {
      throw new Error("BAD_REQUEST: You have already punched out today.");
    }

    await tx
      .update(staffAttendance)
      .set({
        clockOut: now,
        clockOutLat: input.latitude.toFixed(7),
        clockOutLng: input.longitude.toFixed(7),
        clockOutDistanceM: distanceM != null ? distanceM.toFixed(2) : null,
        clockOutGeofenceVerified: verified,
        updatedAt: now,
      })
      .where(
        and(eq(staffAttendance.id, existing.id), eq(staffAttendance.schoolId, schoolId)),
      );

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "staff_attendance",
      recordId: existing.id,
      ipAddress: auditCtx?.ipAddress || "0.0.0.0",
      userAgent: auditCtx?.userAgent || "StaffPunchPWA",
      metadata: {
        event: "STAFF_GEO_CLOCK_OUT",
        istDateKey,
        distanceM,
        geofenceVerified: verified,
      },
    });

    return {
      success: true as const,
      action: "CLOCK_OUT" as const,
      istDateKey,
      distanceM,
      geofenceVerified: verified,
      timestamp: now.toISOString(),
    };
  });
}

export async function reviewOutsidePunchOverride(
  schoolId: string,
  actor: { userId: string; email: string; role: string },
  rawInput: ReviewPunchOverrideInput,
) {
  if (!ADMIN_REVIEW_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Only HR Manager, Principal, or Admin may review punch overrides.");
  }
  const input = reviewPunchOverrideSchema.parse(rawInput);
  return await withTenant(schoolId, async (tx) => {
    const existing = await tx.query.staffAttendance.findFirst({
      where: and(
        eq(staffAttendance.id, input.attendanceId),
        eq(staffAttendance.schoolId, schoolId),
      ),
    });
    if (!existing) {
      throw new Error("NOT_FOUND: Attendance record not found.");
    }
    await tx
      .update(staffAttendance)
      .set({
        punchOverrideStatus: input.decision,
        status: input.decision === "REJECTED" ? "ABSENT" : "PRESENT",
        remarks: input.note?.trim() || existing.remarks,
        updatedAt: new Date(),
      })
      .where(
        and(eq(staffAttendance.id, existing.id), eq(staffAttendance.schoolId, schoolId)),
      );

    await tx.insert(auditLogs).values({
      schoolId,
      userId: actor.userId,
      userEmail: actor.email,
      userRole: actor.role,
      action: "WRITE",
      tableName: "staff_attendance",
      recordId: existing.id,
      ipAddress: "system",
      userAgent: "StaffGeofenceService",
      metadata: {
        event: "STAFF_PUNCH_OVERRIDE_REVIEWED",
        decision: input.decision,
      },
    });

    return { success: true as const, decision: input.decision };
  });
}

export async function getPendingPunchOverridesForSchool(
  schoolId: string,
  actor: { role: string },
) {
  if (!ADMIN_REVIEW_ROLES.has(actor.role)) {
    throw new Error("FORBIDDEN: Only HR Manager, Principal, or Admin may view punch overrides.");
  }
  return await withTenant(schoolId, async (tx) => {
    return await tx.query.staffAttendance.findMany({
      where: and(
        eq(staffAttendance.schoolId, schoolId),
        eq(staffAttendance.punchOverrideStatus, "PENDING_REVIEW"),
      ),
      orderBy: [desc(staffAttendance.createdAt)],
      limit: 50,
    });
  });
}

/**
 * Computes student attendance percentage across mixed ONCE_DAILY and EVERY_PERIOD
 * rows by collapsing each calendar date (IST) to a single daily presence outcome,
 * guaranteeing multi-period rows NEVER double-count or exceed 100%.
 */
export function computeAttendancePercentageByDistinctDate(
  rows: Array<{ attendanceDate: Date | string; status: string }>,
): { presentDays: number; totalDays: number; percentage: number } {
  const byDate = new Map<string, string[]>();
  for (const r of rows) {
    const dt = typeof r.attendanceDate === "string" ? new Date(r.attendanceDate) : r.attendanceDate;
    const key = getTodayIstDateString(dt);
    const list = byDate.get(key) || [];
    list.push(r.status);
    byDate.set(key, list);
  }
  let presentDays = 0;
  let totalDays = 0;
  for (const statuses of byDate.values()) {
    if (statuses.every((s) => s === "HOLIDAY")) continue;
    totalDays++;
    const hasPresent = statuses.some((s) => s === "PRESENT" || s === "LATE");
    const hasHalfDay = statuses.some((s) => s === "HALF_DAY");
    if (hasPresent) presentDays += 1;
    else if (hasHalfDay) presentDays += 0.5;
  }
  if (totalDays === 0) return { presentDays: 0, totalDays: 0, percentage: 0 };
  const percentage = Math.min(100, Math.round((presentDays / totalDays) * 1000) / 10);
  return { presentDays, totalDays, percentage };
}
