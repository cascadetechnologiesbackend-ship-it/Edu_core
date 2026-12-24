import { assertQueryBudget } from "@schoolmitra/database";
import { and, eq, isNull, sql } from "drizzle-orm";
import {
  busBoardingEvents,
  classes,
  drivers,
  routes,
  routeStops,
  sections,
  studentAttendance,
  studentBusPasses,
  students,
} from "@schoolmitra/database/schema";
import { decryptData } from "@/lib/encryption";
import {
  checkAbsentButBoarded,
  evaluateDriverScan,
  type DriverScanInput,
} from "@/lib/parentEventEngine/busBoardingEngine";
import { dispatchParentNotification } from "@/lib/parentEventEngine/notificationMatrix";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { withTenant } from "@/lib/tenant";

function safeDecrypt(val: string | null | undefined, fallback = ""): string {
  if (!val) return fallback;
  try {
    return decryptData(val) || fallback;
  } catch {
    return fallback;
  }
}

export async function getDriverDashboardForActor() {
  const ctx = await requireAuth([
    "DRIVER",
    "TRANSPORT_MANAGER",
    "SCHOOL_ADMIN",
    "SUPER_ADMIN",
  ] as const);
  const school = await requireSchool(ctx);

  return await assertQueryBudget(
    async () =>
      await withTenant(school.id, async (tx) => {
        const driverRecord = await tx.query.drivers.findFirst({
          where: and(
            eq(drivers.schoolId, school.id),
            eq(drivers.userId, ctx.userId),
            isNull(drivers.deletedAt),
          ),
          with: {
            vehicle: true,
            school: true,
          },
        });

        const assignedVehicle = driverRecord?.vehicle || null;
        let assignedRoute: any = null;
        if (driverRecord?.vehicleId) {
          assignedRoute = await tx.query.routes.findFirst({
            where: and(
              eq(routes.schoolId, school.id),
              eq(routes.vehicleId, driverRecord.vehicleId),
              isNull(routes.deletedAt),
            ),
            with: { stops: true },
          });
        }

        const stops = assignedRoute?.stops
          ? [...assignedRoute.stops].sort((a: any, b: any) => a.stopOrder - b.stopOrder)
          : [];

        const decryptedDriver = driverRecord
          ? {
              id: driverRecord.id,
              name: safeDecrypt(driverRecord.nameEncrypted, "Driver"),
              licence: safeDecrypt(driverRecord.licenceEncrypted, "LIC-PENDING"),
              mobile: safeDecrypt(driverRecord.mobileEncrypted, ""),
            }
          : null;

        return {
          role: ctx.role,
          driverExists: Boolean(driverRecord),
          decryptedDriver,
          assignedVehicle,
          assignedRoute,
          stops,
        };
      }),
    { maxQueries: 5, label: "Driver Dashboard" },
  );
}

export async function driverScanStudentForActor(payload: {
  qrCodeData: string;
  direction: "BOARDING" | "ALIGHTING";
  gpsLat?: number | null | undefined;
  gpsLng?: number | null | undefined;
}) {
  const ctx = await requireAuth([
    "DRIVER",
    "TRANSPORT_MANAGER",
    "SCHOOL_ADMIN",
    "SUPER_ADMIN",
  ] as const);
  const school = await requireSchool(ctx);

  return await withTenant(school.id, async (tx) => {
    const [pass] = await tx
      .select()
      .from(studentBusPasses)
      .where(
        and(
          eq(studentBusPasses.schoolId, school.id),
          eq(studentBusPasses.qrCodeData, payload.qrCodeData),
          eq(studentBusPasses.isActive, true),
        ),
      );

    if (!pass) {
      return {
        success: false,
        error: "Invalid, expired, or inactive bus pass QR code.",
      };
    }

    // Strict route ownership check when caller is a DRIVER
    if (ctx.role === "DRIVER") {
      const driverProfile = await tx.query.drivers.findFirst({
        where: and(
          eq(drivers.schoolId, school.id),
          eq(drivers.userId, ctx.userId),
          isNull(drivers.deletedAt),
        ),
        columns: { id: true, vehicleId: true },
      });
      if (!driverProfile?.vehicleId) {
        throw new Error("FORBIDDEN: Driver has no assigned vehicle for route scanning.");
      }
      const [assignedRoute] = await tx
        .select({ id: routes.id })
        .from(routes)
        .where(
          and(
            eq(routes.id, pass.routeId),
            eq(routes.schoolId, school.id),
            eq(routes.vehicleId, driverProfile.vehicleId),
            isNull(routes.deletedAt),
          ),
        )
        .limit(1);
      if (!assignedRoute) {
        throw new Error(
          "FORBIDDEN: Driver cannot scan passes belonging to an unassigned route.",
        );
      }
    }

    const [student] = await tx
      .select({
        id: students.id,
        primaryParentUserId: students.primaryParentUserId,
        firstNameEncrypted: students.firstNameEncrypted,
        lastNameEncrypted: students.lastNameEncrypted,
        currentClassId: students.currentClassId,
        currentSectionId: students.currentSectionId,
      })
      .from(students)
      .where(
        and(
          eq(students.id, pass.studentId),
          eq(students.schoolId, school.id),
          eq(students.isActive, true),
        ),
      );

    if (!student) {
      return {
        success: false,
        error: "Student profile not found or inactive.",
      };
    }

    const firstName = safeDecrypt(student.firstNameEncrypted, "Student");
    const lastName = safeDecrypt(student.lastNameEncrypted, "");

    const [stop] = await tx
      .select({ stopName: routeStops.stopName })
      .from(routeStops)
      .where(and(eq(routeStops.id, pass.routeStopId), eq(routeStops.schoolId, school.id)));

    const [route] = await tx
      .select({ vehicleId: routes.vehicleId, routeName: routes.routeName })
      .from(routes)
      .where(and(eq(routes.id, pass.routeId), eq(routes.schoolId, school.id)));

    let className = "Class";
    if (student.currentClassId) {
      const [c] = await tx
        .select({ displayName: classes.displayName })
        .from(classes)
        .where(and(eq(classes.id, student.currentClassId), eq(classes.schoolId, school.id)));
      if (c?.displayName) className = c.displayName;
    }
    if (student.currentSectionId) {
      const [s] = await tx
        .select({ name: sections.name })
        .from(sections)
        .where(and(eq(sections.id, student.currentSectionId), eq(sections.schoolId, school.id)));
      if (s?.name) className = `${className}-${s.name}`;
    }

    const scanInput: DriverScanInput = {
      qrCodeData: payload.qrCodeData,
      direction: payload.direction,
      scannedByUserId: ctx.userId,
      scannedAt: new Date(),
      gpsLat: payload.gpsLat,
      gpsLng: payload.gpsLng,
    };

    const evaluation = evaluateDriverScan(
      scanInput,
      { id: student.id, firstName, lastName, className },
      {
        id: pass.id,
        passNumber: pass.passNumber,
        routeId: pass.routeId,
        routeStopId: pass.routeStopId,
        stopName: stop?.stopName,
        isActive: pass.isActive,
      },
    );

    if (!evaluation.success || !evaluation.eventPayload || !evaluation.sanitizedStudent) {
      return {
        success: false,
        error: evaluation.error || "Failed to process scan.",
      };
    }

    const now = evaluation.eventPayload.scannedAt;
    await tx.insert(busBoardingEvents).values({
      schoolId: school.id,
      studentId: student.id,
      routeId: pass.routeId,
      direction: payload.direction,
      scannedByUserId: ctx.userId,
      vehicleId: route?.vehicleId || null,
      scannedAt: now,
      gpsLat:
        payload.gpsLat !== undefined && payload.gpsLat !== null
          ? String(payload.gpsLat)
          : null,
      gpsLng:
        payload.gpsLng !== undefined && payload.gpsLng !== null
          ? String(payload.gpsLng)
          : null,
    });

    let absentCrossCheckTriggered = false;
    if (payload.direction === "BOARDING" && student.primaryParentUserId) {
      const todayStr = now.toISOString().split("T")[0]!;
      const [todayAtt] = await tx
        .select({ status: studentAttendance.status })
        .from(studentAttendance)
        .where(
          and(
            eq(studentAttendance.studentId, student.id),
            eq(studentAttendance.schoolId, school.id),
            sql`date(${studentAttendance.attendanceDate}) = ${todayStr}`,
          ),
        );

      if (todayAtt && todayAtt.status === "ABSENT") {
        absentCrossCheckTriggered = true;
        const abbCheck = checkAbsentButBoarded(
          student.id,
          firstName,
          todayAtt.status,
          [{ direction: "BOARDING", scannedAt: now }],
        );

        if (abbCheck.triggered) {
          try {
            await dispatchParentNotification(
              school.id,
              {
                studentId: student.id,
                parentUserId: student.primaryParentUserId,
                tier: "T1_action_required",
                eventKind: "ABSENT_BUT_BOARDED",
                now,
                todayPushCountForParent: 0,
                previouslyDispatchedDedupeKeys: new Set(),
              },
              {
                title: abbCheck.title || "Attendance & Commute Mismatch",
                body: abbCheck.body || "Boarded bus today but marked absent in classroom.",
              },
            );
          } catch {
            // Non-blocking
          }
        }
      }
    }

    return {
      success: true,
      studentName: evaluation.sanitizedStudent.studentName,
      className: evaluation.sanitizedStudent.className,
      stopName: evaluation.sanitizedStudent.stopName,
      direction: evaluation.sanitizedStudent.direction,
      scannedAt: evaluation.sanitizedStudent.scannedAt,
      absentCrossCheckTriggered,
    };
  });
}
