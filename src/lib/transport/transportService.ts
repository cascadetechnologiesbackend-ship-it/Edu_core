import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { TRPCError } from "@trpc/server";
import { withAuthContext, withTenant } from "@schoolmitra/database";
import {
  auditLogs,
  consentRecords,
  departments,
  designations,
  drivers,
  gpsPings,
  roles,
  routeStops,
  routes,
  staff,
  studentBusPasses,
  students,
  userRoles,
  users,
  vehicles,
} from "@schoolmitra/database/schema";
import { requireAuth, requireSchool } from "@/lib/serverAuth";
import { decryptData, encryptData } from "@/lib/encryption";
import { computeMobileSearchHash } from "@/lib/auth/mobilePasswordResetService";
import { assertConsent } from "@/server/middleware/consent";
import { ConsentRequiredError } from "@/lib/dpdp";
import { generateEmployeeCode, normalizeEmployeeCode } from "@/lib/sequenceGenerator";
import { generateRoleTempPassword } from "@/lib/tempPassword";
import { sendSMSWithStatus } from "@/lib/sms";
import { getTransportConsoleMetrics } from "@/lib/roleConsoleEngine";
import { assertQueryBudget } from "@schoolmitra/database";

const TRANSPORT_ROLES = new Set([
  "SUPER_ADMIN",
  "SCHOOL_ADMIN",
  "PRINCIPAL",
  "TRANSPORT_MANAGER",
]);

function safeDecrypt(cipher: string | null | undefined, fallback = ""): string {
  if (!cipher) return fallback;
  try {
    return decryptData(cipher) || fallback;
  } catch {
    return fallback || cipher;
  }
}

async function requireTransportActor() {
  const user = await requireAuth();
  if (!TRANSPORT_ROLES.has(user.role)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Unauthorized: Transport Manager, Principal, or Admin role required.",
    });
  }
  const school = await requireSchool(user);
  return { user, school };
}

export interface SaveVehicleInput {
  busNumber: string;
  registrationNumber: string;
  capacity: number;
  make?: string | null | undefined;
  model?: string | null | undefined;
  yearOfManufacture?: number | null | undefined;
  driverName?: string | null | undefined;
  driverLicence?: string | null | undefined;
  driverMobile?: string | null | undefined;
  conductorName?: string | null | undefined;
  conductorMobile?: string | null | undefined;
}

export interface RegisterDriverVehicleInput {
  vehicleId: string;
  driverName: string;
  driverLicence: string;
  driverMobile: string;
}

export interface SaveRouteInput {
  routeName: string;
  routeCode?: string | null | undefined;
  vehicleId?: string | null | undefined;
}

export interface SaveRouteStopInput {
  routeId: string;
  stopName: string;
  stopOrder: number;
  gpsLatitude?: string | null | undefined;
  gpsLongitude?: string | null | undefined;
  estimatedArrivalTime?: string | null | undefined;
}

export interface SaveBusPassInput {
  studentId: string;
  routeId: string;
  routeStopId: string;
  validFrom: string;
  validTo: string;
}

export interface SubmitGpsPingInput {
  vehicleId: string;
  latitude: number;
  longitude: number;
  speed?: number | null | undefined;
}

export interface CreateDriverAccountInput {
  name: string;
  mobile: string;
  licenceNumber: string;
  vehicleId?: string | null | undefined;
  email?: string | null | undefined;
  employeeCode?: string | null | undefined;
}

export async function getTransportPageDataForActor() {
  const user = await requireAuth();
  const school = await requireSchool(user);

  return await assertQueryBudget(
    () =>
      withTenant(school.id, async (tx) => {
        const [
          vehiclesRaw,
          dedicatedDriversRaw,
          routesRaw,
          passesRaw,
          studentsRaw,
          transportConsents,
        ] = await Promise.all([
          tx.query.vehicles.findMany({
            where: and(eq(vehicles.schoolId, school.id), isNull(vehicles.deletedAt)),
            orderBy: [asc(vehicles.busNumber)],
          }),
          tx.query.drivers.findMany({
            where: and(eq(drivers.schoolId, school.id), isNull(drivers.deletedAt)),
            with: {
              vehicle: true,
              user: true,
              staff: true,
            },
            orderBy: [desc(drivers.createdAt)],
          }),
          tx.query.routes.findMany({
            where: and(eq(routes.schoolId, school.id), isNull(routes.deletedAt)),
            with: {
              vehicle: true,
              stops: {
                orderBy: [asc(routeStops.stopOrder)],
              },
            },
            orderBy: [asc(routes.routeName)],
          }),
          tx.query.studentBusPasses.findMany({
            where: and(
              eq(studentBusPasses.schoolId, school.id),
              eq(studentBusPasses.isActive, true),
            ),
            with: {
              route: true,
              stop: true,
            },
            orderBy: [desc(studentBusPasses.createdAt)],
          }),
          tx.query.students.findMany({
            where: and(eq(students.schoolId, school.id), eq(students.isActive, true)),
            limit: 200,
          }),
          tx.query.consentRecords.findMany({
            where: and(
              eq(consentRecords.schoolId, school.id),
              eq(consentRecords.purposeId, "transport"),
              eq(consentRecords.granted, true),
              isNull(consentRecords.withdrawnAt),
            ),
          }),
        ]);

        const consentedStudentIds = new Set(transportConsents.map((c) => c.studentId));
        const studentNameMap = new Map<string, string>();
        const studentsList = studentsRaw.map((s) => {
          const fullName = `${safeDecrypt(s.firstNameEncrypted, "Student")} ${safeDecrypt(s.lastNameEncrypted, "")}`.trim();
          studentNameMap.set(s.id, fullName);
          return {
            id: s.id,
            name: fullName,
            hasTransportConsent: consentedStudentIds.has(s.id),
          };
        });

        const dedicatedDriversByVehicle = new Map<string, typeof dedicatedDriversRaw[0]>();
        for (const d of dedicatedDriversRaw) {
          if (d.vehicleId && d.isActive) {
            dedicatedDriversByVehicle.set(d.vehicleId, d);
          }
        }

        const vehiclesList = vehiclesRaw.map((v) => {
          const dedicated = dedicatedDriversByVehicle.get(v.id);
          return {
            id: v.id,
            busNumber: v.busNumber,
            registrationNumber: v.registrationNumber,
            capacity: v.capacity,
            make: v.make,
            model: v.model,
            yearOfManufacture: v.yearOfManufacture,
            driverName: dedicated
              ? safeDecrypt(dedicated.nameEncrypted)
              : safeDecrypt(v.driverNameEncrypted),
            driverLicence: dedicated
              ? safeDecrypt(dedicated.licenceEncrypted)
              : safeDecrypt(v.driverLicenceEncrypted),
            driverMobile: dedicated
              ? safeDecrypt(dedicated.mobileEncrypted)
              : safeDecrypt(v.driverMobileEncrypted),
            conductorName: safeDecrypt(v.conductorNameEncrypted) || null,
            conductorMobile: safeDecrypt(v.conductorMobileEncrypted) || null,
          };
        });

        const driversList = dedicatedDriversRaw.map((d) => ({
          id: d.id,
          employeeCode: d.staff?.employeeCode || null,
          name: safeDecrypt(d.nameEncrypted, "Unknown"),
          mobile: safeDecrypt(d.mobileEncrypted),
          licenceNumber: safeDecrypt(d.licenceEncrypted),
          vehicleId: d.vehicleId,
          vehicleBusNumber: d.vehicle?.busNumber || null,
          vehicleRegNumber: d.vehicle?.registrationNumber || null,
          loginEmail: d.user?.email || "",
          isActive: d.isActive,
          mustChangePassword: d.user?.mustChangePassword ?? true,
          createdAt: d.createdAt.toISOString(),
        }));

        const passesList = passesRaw.map((p) => ({
          id: p.id,
          passNumber: p.passNumber,
          studentId: p.studentId,
          routeId: p.routeId,
          routeStopId: p.routeStopId,
          validFrom: p.validFrom.toISOString(),
          validTo: p.validTo.toISOString(),
          qrCodeData: p.qrCodeData,
          studentName: studentNameMap.get(p.studentId) || "Unknown Student",
          routeName: p.route?.routeName || "Unknown Route",
          stopName: p.stop?.stopName || "Unknown Stop",
        }));

        const routesList = routesRaw.map((r) => ({
          id: r.id,
          routeName: r.routeName,
          routeCode: r.routeCode,
          vehicleId: r.vehicleId,
          vehicle: r.vehicle
            ? {
                id: r.vehicle.id,
                busNumber: r.vehicle.busNumber,
                registrationNumber: r.vehicle.registrationNumber,
              }
            : null,
          stops: (r.stops || []).map((st) => ({
            id: st.id,
            stopName: st.stopName,
            stopOrder: st.stopOrder,
            gpsLatitude: st.gpsLatitude,
            gpsLongitude: st.gpsLongitude,
            estimatedArrivalTime: st.estimatedArrivalTime,
          })),
        }));

        return {
          vehicles: vehiclesList,
          driversList,
          routesList,
          passes: passesList,
          students: studentsList,
          role: user.role,
          userId: user.userId,
          isAdmin: TRANSPORT_ROLES.has(user.role),
        };
      }),
    { maxQueries: 10, label: "Transport & Fleet Management" },
  );
}

export async function saveVehicleForActor(data: SaveVehicleInput) {
  const { user, school } = await requireTransportActor();

  if (!data.busNumber?.trim() || !data.registrationNumber?.trim()) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Bus number and registration number are required.",
    });
  }
  if (!Number.isFinite(data.capacity) || data.capacity < 1) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Vehicle capacity must be at least 1.",
    });
  }

  return await withTenant(school.id, async (tx) => {
    const [newVehicle] = await tx
      .insert(vehicles)
      .values({
        schoolId: school.id,
        busNumber: data.busNumber.trim(),
        registrationNumber: data.registrationNumber.trim().toUpperCase(),
        capacity: Math.floor(data.capacity),
        make: data.make?.trim() || null,
        model: data.model?.trim() || null,
        yearOfManufacture: data.yearOfManufacture ?? null,
        driverNameEncrypted: data.driverName?.trim()
          ? encryptData(data.driverName.trim())
          : null,
        driverLicenceEncrypted: data.driverLicence?.trim()
          ? encryptData(data.driverLicence.trim())
          : null,
        driverMobileEncrypted: data.driverMobile?.trim()
          ? encryptData(data.driverMobile.trim())
          : null,
        conductorNameEncrypted: data.conductorName?.trim()
          ? encryptData(data.conductorName.trim())
          : null,
        conductorMobileEncrypted: data.conductorMobile?.trim()
          ? encryptData(data.conductorMobile.trim())
          : null,
      })
      .returning();

    if (!newVehicle) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to save vehicle.",
      });
    }

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "WRITE",
      tableName: "vehicles",
      recordId: newVehicle.id,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: {
        busNumber: data.busNumber.trim(),
        registrationNumber: data.registrationNumber.trim().toUpperCase(),
      },
    });

    return {
      success: true,
      vehicle: {
        id: newVehicle.id,
        busNumber: newVehicle.busNumber,
        registrationNumber: newVehicle.registrationNumber,
        capacity: newVehicle.capacity,
      },
    };
  });
}

export async function registerDriverOnVehicleForActor(data: RegisterDriverVehicleInput) {
  const { user, school } = await requireTransportActor();

  return await withTenant(school.id, async (tx) => {
    const vehicle = await tx.query.vehicles.findFirst({
      where: and(
        eq(vehicles.id, data.vehicleId),
        eq(vehicles.schoolId, school.id),
        isNull(vehicles.deletedAt),
      ),
    });
    if (!vehicle) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Vehicle not found in this school.",
      });
    }

    await tx
      .update(vehicles)
      .set({
        driverNameEncrypted: encryptData(data.driverName.trim()),
        driverLicenceEncrypted: encryptData(data.driverLicence.trim()),
        driverMobileEncrypted: encryptData(data.driverMobile.trim()),
        updatedAt: new Date(),
      })
      .where(and(eq(vehicles.id, data.vehicleId), eq(vehicles.schoolId, school.id)));

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "WRITE",
      tableName: "vehicles",
      recordId: data.vehicleId,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: { action: "REGISTER_VEHICLE_DRIVER" },
    });

    return { success: true };
  });
}

export async function getVehiclesForActor() {
  const user = await requireAuth();
  const school = await requireSchool(user);

  return await withTenant(school.id, async (tx) => {
    const list = await tx.query.vehicles.findMany({
      where: and(eq(vehicles.schoolId, school.id), isNull(vehicles.deletedAt)),
      orderBy: [asc(vehicles.busNumber)],
    });

    const dedicatedDrivers = await tx.query.drivers.findMany({
      where: and(
        eq(drivers.schoolId, school.id),
        eq(drivers.isActive, true),
        isNull(drivers.deletedAt),
      ),
    });

    const byVehicle = new Map<string, typeof dedicatedDrivers[0]>();
    for (const d of dedicatedDrivers) {
      if (d.vehicleId) byVehicle.set(d.vehicleId, d);
    }

    return list.map((v) => {
      const dedicated = byVehicle.get(v.id);
      return {
        id: v.id,
        busNumber: v.busNumber,
        registrationNumber: v.registrationNumber,
        capacity: v.capacity,
        make: v.make,
        model: v.model,
        yearOfManufacture: v.yearOfManufacture,
        driverName: dedicated
          ? safeDecrypt(dedicated.nameEncrypted)
          : safeDecrypt(v.driverNameEncrypted),
        driverLicence: dedicated
          ? safeDecrypt(dedicated.licenceEncrypted)
          : safeDecrypt(v.driverLicenceEncrypted),
        driverMobile: dedicated
          ? safeDecrypt(dedicated.mobileEncrypted)
          : safeDecrypt(v.driverMobileEncrypted),
        conductorName: safeDecrypt(v.conductorNameEncrypted) || null,
        conductorMobile: safeDecrypt(v.conductorMobileEncrypted) || null,
        userId: user.userId,
      };
    });
  });
}

export async function saveRouteForActor(data: SaveRouteInput) {
  const { user, school } = await requireTransportActor();

  if (!data.routeName?.trim()) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Route name is required.",
    });
  }

  return await withTenant(school.id, async (tx) => {
    if (data.vehicleId) {
      const v = await tx.query.vehicles.findFirst({
        where: and(
          eq(vehicles.id, data.vehicleId),
          eq(vehicles.schoolId, school.id),
          isNull(vehicles.deletedAt),
        ),
        columns: { id: true },
      });
      if (!v) {
        throw new TRPCError({
          code: "NOT_FOUND",
          message: "Assigned vehicle does not belong to this school.",
        });
      }
    }

    const [newRoute] = await tx
      .insert(routes)
      .values({
        schoolId: school.id,
        routeName: data.routeName.trim(),
        routeCode: data.routeCode?.trim() || null,
        vehicleId: data.vehicleId || null,
      })
      .returning();

    if (!newRoute) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to save route.",
      });
    }

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "WRITE",
      tableName: "routes",
      recordId: newRoute.id,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: { routeName: data.routeName.trim() },
    });

    return {
      success: true,
      route: {
        id: newRoute.id,
        routeName: newRoute.routeName,
        routeCode: newRoute.routeCode,
        vehicleId: newRoute.vehicleId,
      },
    };
  });
}

export async function saveRouteStopForActor(data: SaveRouteStopInput) {
  const { user, school } = await requireTransportActor();

  if (!data.stopName?.trim()) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Stop name is required.",
    });
  }

  return await withTenant(school.id, async (tx) => {
    const route = await tx.query.routes.findFirst({
      where: and(
        eq(routes.id, data.routeId),
        eq(routes.schoolId, school.id),
        isNull(routes.deletedAt),
      ),
      columns: { id: true },
    });
    if (!route) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Route not found in this school.",
      });
    }

    const [newStop] = await tx
      .insert(routeStops)
      .values({
        routeId: data.routeId,
        schoolId: school.id,
        stopName: data.stopName.trim(),
        stopOrder: Math.max(1, Math.floor(data.stopOrder)),
        gpsLatitude: data.gpsLatitude?.trim() || null,
        gpsLongitude: data.gpsLongitude?.trim() || null,
        estimatedArrivalTime: data.estimatedArrivalTime?.trim() || null,
      })
      .returning();

    if (!newStop) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to save route stop.",
      });
    }

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "WRITE",
      tableName: "route_stops",
      recordId: newStop.id,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: { routeId: data.routeId, stopName: data.stopName.trim() },
    });

    return {
      success: true,
      stop: {
        id: newStop.id,
        routeId: newStop.routeId,
        stopName: newStop.stopName,
        stopOrder: newStop.stopOrder,
      },
    };
  });
}

export async function saveBusPassForActor(data: SaveBusPassInput) {
  const { user, school } = await requireTransportActor();

  const validFrom = new Date(data.validFrom);
  const validTo = new Date(data.validTo);
  if (
    Number.isNaN(validFrom.getTime()) ||
    Number.isNaN(validTo.getTime()) ||
    validTo < validFrom
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Invalid bus pass validity date range.",
    });
  }

  return await withTenant(school.id, async (tx) => {
    const [student, route, stop] = await Promise.all([
      tx.query.students.findFirst({
        where: and(eq(students.id, data.studentId), eq(students.schoolId, school.id)),
        columns: { id: true },
      }),
      tx.query.routes.findFirst({
        where: and(
          eq(routes.id, data.routeId),
          eq(routes.schoolId, school.id),
          isNull(routes.deletedAt),
        ),
        columns: { id: true },
      }),
      tx.query.routeStops.findFirst({
        where: and(
          eq(routeStops.id, data.routeStopId),
          eq(routeStops.routeId, data.routeId),
          eq(routeStops.schoolId, school.id),
        ),
        columns: { id: true },
      }),
    ]);

    if (!student) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Student not found in this school.",
      });
    }
    if (!route) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Route not found in this school.",
      });
    }
    if (!stop) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "Selected stop does not belong to the chosen route in this school.",
      });
    }

    try {
      await assertConsent(data.studentId, "transport", tx);
    } catch (err) {
      if (err instanceof ConsentRequiredError) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: err.message,
        });
      }
      throw err;
    }

    const passNumber = `BP-${Date.now().toString().slice(-6)}-${crypto
      .randomBytes(2)
      .toString("hex")
      .toUpperCase()}`;
    const qrCodeData = JSON.stringify({
      passNumber,
      studentId: data.studentId,
      routeId: data.routeId,
      stopId: data.routeStopId,
    });

    const [created] = await tx
      .insert(studentBusPasses)
      .values({
        schoolId: school.id,
        studentId: data.studentId,
        routeId: data.routeId,
        routeStopId: data.routeStopId,
        passNumber,
        validFrom,
        validTo,
        qrCodeData,
        isActive: true,
      })
      .returning();

    if (!created) {
      throw new TRPCError({
        code: "INTERNAL_SERVER_ERROR",
        message: "Failed to create bus pass.",
      });
    }

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "WRITE",
      tableName: "student_bus_passes",
      recordId: created.id,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: {
        passNumber,
        studentId: data.studentId,
        routeId: data.routeId,
      },
    });

    return { success: true, passNumber };
  });
}

export async function submitGpsPingForActor(data: SubmitGpsPingInput) {
  const user = await requireAuth();
  if (!TRANSPORT_ROLES.has(user.role) && user.role !== "DRIVER") {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "Unauthorized to submit GPS telemetry.",
    });
  }
  const school = await requireSchool(user);

  if (
    !Number.isFinite(data.latitude) ||
    data.latitude < -90 ||
    data.latitude > 90 ||
    !Number.isFinite(data.longitude) ||
    data.longitude < -180 ||
    data.longitude > 180
  ) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Invalid GPS coordinates.",
    });
  }

  return await withTenant(school.id, async (tx) => {
    const vehicle = await tx.query.vehicles.findFirst({
      where: and(
        eq(vehicles.id, data.vehicleId),
        eq(vehicles.schoolId, school.id),
        isNull(vehicles.deletedAt),
      ),
      columns: { id: true },
    });
    if (!vehicle) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Vehicle not found in this school.",
      });
    }

    const [ping] = await tx
      .insert(gpsPings)
      .values({
        vehicleId: data.vehicleId,
        latitude: String(data.latitude),
        longitude: String(data.longitude),
        speed: data.speed != null ? String(data.speed) : "0",
        recordedAt: new Date(),
      })
      .returning();

    return {
      success: true,
      pingId: ping?.id ?? null,
      recordedAt: ping?.recordedAt?.toISOString() ?? new Date().toISOString(),
    };
  });
}

export async function getLiveGpsPingForActor(
  actor: { userId: string; role: string; schoolId?: string | null },
  vehicleId: string,
): Promise<
  | {
      ok: true;
      ping: {
        latitude: number;
        longitude: number;
        speed: number;
        recordedAt: Date;
      } | null;
    }
  | { ok: false; status: 400 | 403 | 404; error: string }
> {
  if (!vehicleId) {
    return { ok: false, status: 400, error: "vehicleId parameter is required" };
  }

  if (actor.role === "SUPER_ADMIN") {
    const vehicle = await withAuthContext(async (tx) =>
      tx.query.vehicles.findFirst({
        where: eq(vehicles.id, vehicleId),
        columns: { id: true, schoolId: true },
      }),
    );
    if (!vehicle) {
      return { ok: false, status: 404, error: "Vehicle not found" };
    }

    const latestPing = await withTenant(vehicle.schoolId, async (tx) =>
      tx.query.gpsPings.findFirst({
        where: eq(gpsPings.vehicleId, vehicleId),
        orderBy: [desc(gpsPings.recordedAt)],
      }),
    );
    if (!latestPing) return { ok: true, ping: null };
    return {
      ok: true,
      ping: {
        latitude: parseFloat(latestPing.latitude),
        longitude: parseFloat(latestPing.longitude),
        speed: latestPing.speed ? parseFloat(latestPing.speed) : 0,
        recordedAt: latestPing.recordedAt,
      },
    };
  }

  if (!actor.schoolId) {
    return { ok: false, status: 403, error: "Unauthorized" };
  }

  return await withTenant(actor.schoolId, async (tx) => {
    const vehicle = await tx.query.vehicles.findFirst({
      where: and(
        eq(vehicles.id, vehicleId),
        eq(vehicles.schoolId, actor.schoolId!),
      ),
      columns: { id: true, schoolId: true },
    });
    if (!vehicle) {
      return { ok: false, status: 404, error: "Vehicle not found" };
    }

    const latestPing = await tx.query.gpsPings.findFirst({
      where: eq(gpsPings.vehicleId, vehicleId),
      orderBy: [desc(gpsPings.recordedAt)],
    });
    if (!latestPing) return { ok: true, ping: null };
    return {
      ok: true,
      ping: {
        latitude: parseFloat(latestPing.latitude),
        longitude: parseFloat(latestPing.longitude),
        speed: latestPing.speed ? parseFloat(latestPing.speed) : 0,
        recordedAt: latestPing.recordedAt,
      },
    };
  });
}

export async function recordDeviceGpsPing(
  incomingKey: string | undefined,
  body: { vehicleId?: unknown; latitude?: unknown; longitude?: unknown; speed?: unknown },
): Promise<
  | { ok: true; pingId: string; recordedAt: Date }
  | { ok: false; status: 400 | 401 | 404 | 500; error: string }
> {
  const expectedKey =
    process.env.GPS_DEVICE_API_KEY ||
    (process.env.NODE_ENV !== "production" ? "dev-gps-tracker-secret" : null);

  if (!expectedKey || !incomingKey) {
    return { ok: false, status: 401, error: "Unauthorized GPS tracker device" };
  }

  const expBuf = Buffer.from(expectedKey, "utf8");
  const incBuf = Buffer.from(incomingKey, "utf8");
  if (expBuf.length !== incBuf.length || !crypto.timingSafeEqual(expBuf, incBuf)) {
    return { ok: false, status: 401, error: "Invalid tracker API key" };
  }

  const vehicleId = typeof body?.vehicleId === "string" ? body.vehicleId.trim() : "";
  if (!vehicleId || body?.latitude == null || body?.longitude == null) {
    return {
      ok: false,
      status: 400,
      error: "vehicleId, latitude, and longitude are required",
    };
  }

  const lat = parseFloat(String(body.latitude));
  const lng = parseFloat(String(body.longitude));
  if (isNaN(lat) || lat < -90 || lat > 90 || isNaN(lng) || lng < -180 || lng > 180) {
    return { ok: false, status: 400, error: "Invalid latitude or longitude range" };
  }

  const vehicle = await withAuthContext(async (tx) =>
    tx.query.vehicles.findFirst({
      where: and(eq(vehicles.id, vehicleId), isNull(vehicles.deletedAt)),
      columns: { id: true, schoolId: true },
    }),
  );
  if (!vehicle) {
    return { ok: false, status: 404, error: "Vehicle not found" };
  }

  const [ping] = await withTenant(vehicle.schoolId, async (tx) =>
    tx
      .insert(gpsPings)
      .values({
        vehicleId,
        latitude: String(lat),
        longitude: String(lng),
        speed: body.speed != null ? String(body.speed) : "0",
        recordedAt: new Date(),
      })
      .returning(),
  );

  if (!ping) {
    return { ok: false, status: 500, error: "Failed to record ping" };
  }

  return { ok: true, pingId: ping.id, recordedAt: ping.recordedAt };
}

export async function createDriverForActor(data: CreateDriverAccountInput): Promise<{
  success: boolean;
  driverId?: string;
  employeeCode?: string;
  loginEmail?: string;
  defaultPassword?: string;
  message?: string;
}> {
  const { user, school } = await requireTransportActor();

  const cleanName = (data.name || "").trim();
  const cleanLicence = (data.licenceNumber || "").trim();
  const digits = (data.mobile || "").replace(/\D/g, "");
  const cleanMobile = digits.length >= 10 ? digits.slice(-10) : digits;

  if (!cleanName || cleanMobile.length !== 10 || !cleanLicence) {
    return {
      success: false,
      message: "Driver name, valid 10-digit mobile number, and licence number are required.",
    };
  }

  const loginEmail = (
    data.email?.trim() || `${cleanMobile}@driver.schoolmitra.internal`
  ).toLowerCase();
  const defaultPassword = generateRoleTempPassword("DRIVER", cleanMobile);
  const passwordHash = await bcrypt.hash(defaultPassword, 12);

  const txRes = await withTenant(school.id, async (tx) => {
    if (data.vehicleId) {
      const vehicle = await tx.query.vehicles.findFirst({
        where: and(
          eq(vehicles.id, data.vehicleId),
          eq(vehicles.schoolId, school.id),
          isNull(vehicles.deletedAt),
        ),
        columns: { id: true },
      });
      if (!vehicle) {
        return {
          success: false as const,
          message: "Selected vehicle does not belong to this school.",
        };
      }
    }

    const existingUser = await tx.query.users.findFirst({
      where: and(eq(users.schoolId, school.id), eq(users.email, loginEmail)),
      columns: { id: true },
    });
    if (existingUser) {
      return {
        success: false as const,
        message: "A user account with this email/mobile already exists.",
      };
    }

    let transportDept = await tx.query.departments.findFirst({
      where: and(eq(departments.schoolId, school.id), eq(departments.name, "Transport & Fleet")),
    });
    if (!transportDept) {
      const [createdDept] = await tx
        .insert(departments)
        .values({
          schoolId: school.id,
          name: "Transport & Fleet",
          isActive: true,
        })
        .returning();
      transportDept = createdDept!;
    }

    let driverDesig = await tx.query.designations.findFirst({
      where: and(eq(designations.schoolId, school.id), eq(designations.mappedRole, "DRIVER")),
    });
    if (!driverDesig) {
      const [createdDesig] = await tx
        .insert(designations)
        .values({
          schoolId: school.id,
          departmentId: transportDept.id,
          name: "Bus Driver",
          mappedRole: "DRIVER",
          isTeaching: false,
          isActive: true,
        })
        .returning();
      driverDesig = createdDesig!;
    }

    let empCode = data.employeeCode?.trim()
      ? normalizeEmployeeCode(data.employeeCode.trim())
      : await generateEmployeeCode(school.id, "DRIVER", {}, tx);

    const existingEmp = await tx.query.staff.findFirst({
      where: and(
        eq(staff.schoolId, school.id),
        sql`LOWER(${staff.employeeCode}) = LOWER(${empCode})`,
      ),
      columns: { id: true },
    });
    if (existingEmp) {
      if (data.employeeCode?.trim()) {
        return {
          success: false as const,
          message: `Employee code ${empCode} is already in use.`,
        };
      }
      empCode = await generateEmployeeCode(school.id, "DRIVER", {}, tx);
    }

    const parts = cleanName.split(/\s+/);
    const firstName = parts[0] || cleanName;
    const lastName = parts.slice(1).join(" ") || "-";

    const [createdUser] = await tx
      .insert(users)
      .values({
        schoolId: school.id,
        email: loginEmail,
        mobileEncrypted: encryptData(cleanMobile),
        mobileSearchHash: cleanMobile ? computeMobileSearchHash(cleanMobile) : null,
        passwordHash,
        mustChangePassword: true,
        isActive: true,
      })
      .returning();

    if (!createdUser) {
      throw new Error("Failed to create user account for driver.");
    }

    const driverRole = await tx.query.roles.findFirst({
      where: eq(roles.name, "DRIVER"),
      columns: { id: true },
    });
    if (driverRole) {
      await tx.insert(userRoles).values({
        userId: createdUser.id,
        roleId: driverRole.id,
        schoolId: school.id,
      });
    }

    const [createdStaff] = await tx
      .insert(staff)
      .values({
        schoolId: school.id,
        userId: createdUser.id,
        employeeCode: empCode,
        departmentId: transportDept.id,
        designationId: driverDesig.id,
        contractType: "PERMANENT",
        joiningDate: new Date(),
        firstNameEncrypted: encryptData(firstName),
        lastNameEncrypted: encryptData(lastName),
        dateOfBirthEncrypted: encryptData("1990-01-01"),
        genderEncrypted: encryptData("OTHER"),
        mobileEncrypted: encryptData(cleanMobile),
        emailEncrypted: encryptData(loginEmail),
        isActive: true,
        legalHold: false,
      })
      .returning();

    if (!createdStaff) {
      throw new Error("Failed to create staff profile for driver.");
    }

    const [createdDriver] = await tx
      .insert(drivers)
      .values({
        schoolId: school.id,
        vehicleId: data.vehicleId || null,
        userId: createdUser.id,
        staffId: createdStaff.id,
        nameEncrypted: encryptData(cleanName),
        mobileEncrypted: encryptData(cleanMobile),
        licenceEncrypted: encryptData(cleanLicence),
        isActive: true,
      })
      .returning();

    if (!createdDriver) {
      throw new Error("Failed to create driver record.");
    }

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "WRITE",
      tableName: "drivers",
      recordId: createdDriver.id,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: { employeeCode: empCode, vehicleId: data.vehicleId || null },
    });

    return {
      success: true as const,
      driverId: createdDriver.id,
      employeeCode: empCode,
      loginEmail,
      defaultPassword,
    };
  });

  if (!txRes.success) {
    return txRes;
  }

  try {
    const appBaseUrl =
      process.env.NEXT_PUBLIC_APP_URL ||
      (process.env.NODE_ENV === "production" ? "" : "http://localhost:3002");
    if (!appBaseUrl) {
      throw new Error("FATAL: NEXT_PUBLIC_APP_URL must be configured in production.");
    }
    await sendSMSWithStatus(
      `+91${cleanMobile}`,
      `Welcome to ${school.name} Transport Team! Login at ${appBaseUrl}/login with ID: ${txRes.loginEmail} and Password: ${txRes.defaultPassword}`,
    );
  } catch {
    // Non-blocking SMS dispatch
  }

  return txRes;
}

export async function getDriversForActor() {
  const { school } = await requireTransportActor();

  return await withTenant(school.id, async (tx) => {
    const list = await tx.query.drivers.findMany({
      where: and(eq(drivers.schoolId, school.id), isNull(drivers.deletedAt)),
      with: {
        vehicle: true,
        user: true,
        staff: true,
      },
      orderBy: [desc(drivers.createdAt)],
    });

    return list.map((d) => ({
      id: d.id,
      employeeCode: d.staff?.employeeCode || null,
      name: safeDecrypt(d.nameEncrypted, "Unknown"),
      mobile: safeDecrypt(d.mobileEncrypted),
      licenceNumber: safeDecrypt(d.licenceEncrypted),
      vehicleId: d.vehicleId,
      vehicleBusNumber: d.vehicle?.busNumber || null,
      vehicleRegNumber: d.vehicle?.registrationNumber || null,
      loginEmail: d.user?.email || "",
      isActive: d.isActive,
      mustChangePassword: d.user?.mustChangePassword ?? true,
      createdAt: d.createdAt.toISOString(),
    }));
  });
}

export async function toggleDriverStatusForActor(id: string, isActive: boolean) {
  const { user, school } = await requireTransportActor();

  return await withTenant(school.id, async (tx) => {
    const [updated] = await tx
      .update(drivers)
      .set({ isActive, updatedAt: new Date() })
      .where(
        and(eq(drivers.id, id), eq(drivers.schoolId, school.id), isNull(drivers.deletedAt)),
      )
      .returning();

    if (!updated) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Driver not found in this school.",
      });
    }

    await tx
      .update(users)
      .set({ isActive, updatedAt: new Date() })
      .where(and(eq(users.id, updated.userId), eq(users.schoolId, school.id)));

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "WRITE",
      tableName: "drivers",
      recordId: id,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: { isActive },
    });

    return { success: true };
  });
}

export async function deleteDriverForActor(id: string) {
  const { user, school } = await requireTransportActor();

  return await withTenant(school.id, async (tx) => {
    const now = new Date();
    const [deleted] = await tx
      .update(drivers)
      .set({ deletedAt: now, isActive: false, updatedAt: now })
      .where(
        and(eq(drivers.id, id), eq(drivers.schoolId, school.id), isNull(drivers.deletedAt)),
      )
      .returning();

    if (!deleted) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: "Driver not found in this school.",
      });
    }

    await tx
      .update(users)
      .set({ isActive: false, deletedAt: now, updatedAt: now })
      .where(and(eq(users.id, deleted.userId), eq(users.schoolId, school.id)));

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "DELETE",
      tableName: "drivers",
      recordId: id,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: { deletedAt: now.toISOString() },
    });

    return { success: true };
  });
}

export async function getTransportDashboardMetricsForActor() {
  const { user } = await requireTransportActor();
  const school = await requireSchool(user);

  const metrics = await assertQueryBudget(
    () => getTransportConsoleMetrics(school.id),
    { maxQueries: 10, label: "Transport Manager Console" },
  );

  return {
    schoolName: school.name,
    metrics,
  };
}

export async function deleteVehicleForActor(vehicleId: string) {
  const { user, school } = await requireTransportActor();

  return await withTenant(school.id, async (tx) => {
    const [existing] = await tx
      .select()
      .from(vehicles)
      .where(and(eq(vehicles.id, vehicleId), eq(vehicles.schoolId, school.id)))
      .limit(1);
    if (!existing) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Vehicle not found in this school." });
    }

    const activeRoute = await tx
      .select({ id: routes.id })
      .from(routes)
      .where(
        and(
          eq(routes.schoolId, school.id),
          eq(routes.vehicleId, vehicleId),
          eq(routes.isActive, true),
        ),
      )
      .limit(1);

    if (activeRoute.length > 0) {
      return {
        success: false,
        message: "Cannot remove vehicle while it is assigned to an active route.",
      };
    }

    await tx
      .update(vehicles)
      .set({ isActive: false, updatedAt: new Date() })
      .where(and(eq(vehicles.id, vehicleId), eq(vehicles.schoolId, school.id)));

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "DELETE",
      tableName: "vehicles",
      recordId: vehicleId,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: { action: "DEACTIVATE_VEHICLE", busNumber: existing.busNumber },
    });

    return { success: true };
  });
}

export async function deleteRouteForActor(routeId: string) {
  const { user, school } = await requireTransportActor();

  return await withTenant(school.id, async (tx) => {
    const [existing] = await tx
      .select()
      .from(routes)
      .where(and(eq(routes.id, routeId), eq(routes.schoolId, school.id)))
      .limit(1);
    if (!existing) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Route not found in this school." });
    }

    const activePass = await tx
      .select({ id: studentBusPasses.id })
      .from(studentBusPasses)
      .where(
        and(
          eq(studentBusPasses.schoolId, school.id),
          eq(studentBusPasses.routeId, routeId),
          eq(studentBusPasses.isActive, true),
        ),
      )
      .limit(1);

    if (activePass.length > 0) {
      return {
        success: false,
        message: "Cannot remove route while active student bus passes exist on it.",
      };
    }

    await tx
      .update(routes)
      .set({ isActive: false, updatedAt: new Date() })
      .where(and(eq(routes.id, routeId), eq(routes.schoolId, school.id)));

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "DELETE",
      tableName: "routes",
      recordId: routeId,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: { action: "DEACTIVATE_ROUTE", routeName: existing.routeName },
    });

    return { success: true };
  });
}

export async function deleteRouteStopForActor(stopId: string) {
  const { user, school } = await requireTransportActor();

  return await withTenant(school.id, async (tx) => {
    const [existing] = await tx
      .select()
      .from(routeStops)
      .where(and(eq(routeStops.id, stopId), eq(routeStops.schoolId, school.id)))
      .limit(1);
    if (!existing) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Route stop not found in this school." });
    }

    const activePass = await tx
      .select({ id: studentBusPasses.id })
      .from(studentBusPasses)
      .where(
        and(
          eq(studentBusPasses.schoolId, school.id),
          eq(studentBusPasses.routeStopId, stopId),
          eq(studentBusPasses.isActive, true),
        ),
      )
      .limit(1);

    if (activePass.length > 0) {
      return {
        success: false,
        message: "Cannot remove stop while active student bus passes reference it.",
      };
    }

    await tx
      .delete(routeStops)
      .where(and(eq(routeStops.id, stopId), eq(routeStops.schoolId, school.id)));

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "DELETE",
      tableName: "route_stops",
      recordId: stopId,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: { action: "DELETE_ROUTE_STOP", stopName: existing.stopName },
    });

    return { success: true };
  });
}

export async function revokeBusPassForActor(passId: string, reason?: string) {
  const { user, school } = await requireTransportActor();

  return await withTenant(school.id, async (tx) => {
    const [existing] = await tx
      .select()
      .from(studentBusPasses)
      .where(
        and(eq(studentBusPasses.id, passId), eq(studentBusPasses.schoolId, school.id)),
      )
      .limit(1);
    if (!existing) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Bus pass not found in this school." });
    }

    await tx
      .update(studentBusPasses)
      .set({ isActive: false, updatedAt: new Date() })
      .where(
        and(eq(studentBusPasses.id, passId), eq(studentBusPasses.schoolId, school.id)),
      );

    await tx.insert(auditLogs).values({
      schoolId: school.id,
      userId: user.userId,
      userEmail: user.email || "[system]",
      userRole: user.role,
      action: "DELETE",
      tableName: "student_bus_passes",
      recordId: passId,
      ipAddress: "0.0.0.0",
      userAgent: "BackendRPC",
      metadata: { action: "REVOKE_BUS_PASS", reason: reason?.trim() || null },
    });

    return { success: true };
  });
}
