import { z } from "zod";
import {
  createTRPCRouter,
  driverProcedure,
  protectedProcedure,
  transportManagerProcedure,
} from "../trpc";
import {
  createDriverForActor,
  deleteDriverForActor,
  deleteRouteForActor,
  deleteRouteStopForActor,
  deleteVehicleForActor,
  getDriversForActor,
  getTransportDashboardMetricsForActor,
  getTransportPageDataForActor,
  getVehiclesForActor,
  registerDriverOnVehicleForActor,
  revokeBusPassForActor,
  saveBusPassForActor,
  saveRouteForActor,
  saveRouteStopForActor,
  saveVehicleForActor,
  submitGpsPingForActor,
  toggleDriverStatusForActor,
} from "@/lib/transport/transportService";

export const transportRouter = createTRPCRouter({
  getPageData: transportManagerProcedure.query(() =>
    getTransportPageDataForActor(),
  ),

  getDashboardMetrics: transportManagerProcedure.query(() =>
    getTransportDashboardMetricsForActor(),
  ),

  getVehicles: protectedProcedure.query(() => getVehiclesForActor()),

  saveVehicle: transportManagerProcedure
    .input(
      z.object({
        busNumber: z.string().min(1).max(60),
        registrationNumber: z.string().min(1).max(60),
        capacity: z.number().int().min(1).max(120),
        make: z.string().max(100).nullable().optional(),
        model: z.string().max(100).nullable().optional(),
        yearOfManufacture: z.number().int().min(1980).max(2100).nullable().optional(),
        driverName: z.string().max(120).nullable().optional(),
        driverLicence: z.string().max(80).nullable().optional(),
        driverMobile: z.string().max(20).nullable().optional(),
        conductorName: z.string().max(120).nullable().optional(),
        conductorMobile: z.string().max(20).nullable().optional(),
      }),
    )
    .mutation(({ input }) => saveVehicleForActor(input)),

  registerDriver: transportManagerProcedure
    .input(
      z.object({
        vehicleId: z.string().uuid(),
        driverName: z.string().min(1).max(120),
        driverLicence: z.string().min(1).max(80),
        driverMobile: z.string().min(6).max(20),
      }),
    )
    .mutation(({ input }) => registerDriverOnVehicleForActor(input)),

  saveRoute: transportManagerProcedure
    .input(
      z.object({
        routeName: z.string().min(1).max(120),
        routeCode: z.string().max(40).nullable().optional(),
        vehicleId: z.string().uuid().nullable().optional(),
      }),
    )
    .mutation(({ input }) => saveRouteForActor(input)),

  saveRouteStop: transportManagerProcedure
    .input(
      z.object({
        routeId: z.string().uuid(),
        stopName: z.string().min(1).max(120),
        stopOrder: z.number().int().min(1).max(200),
        gpsLatitude: z.string().max(32).nullable().optional(),
        gpsLongitude: z.string().max(32).nullable().optional(),
        estimatedArrivalTime: z.string().max(20).nullable().optional(),
      }),
    )
    .mutation(({ input }) => saveRouteStopForActor(input)),

  saveBusPass: transportManagerProcedure
    .input(
      z.object({
        studentId: z.string().uuid(),
        routeId: z.string().uuid(),
        routeStopId: z.string().uuid(),
        validFrom: z.string().min(1),
        validTo: z.string().min(1),
      }),
    )
    .mutation(({ input }) => saveBusPassForActor(input)),

  submitGpsPing: driverProcedure
    .input(
      z.object({
        vehicleId: z.string().uuid(),
        latitude: z.number().min(-90).max(90),
        longitude: z.number().min(-180).max(180),
        speed: z.number().min(0).max(300).nullable().optional(),
      }),
    )
    .mutation(({ input }) => submitGpsPingForActor(input)),

  getDrivers: transportManagerProcedure.query(() => getDriversForActor()),

  createDriver: transportManagerProcedure
    .input(
      z.object({
        name: z.string().min(1).max(120),
        mobile: z.string().min(10).max(20),
        licenceNumber: z.string().min(1).max(80),
        vehicleId: z.string().uuid().nullable().optional(),
        email: z.string().email().nullable().optional(),
        employeeCode: z.string().max(40).nullable().optional(),
      }),
    )
    .mutation(({ input }) => createDriverForActor(input)),

  toggleDriverStatus: transportManagerProcedure
    .input(
      z.object({
        id: z.string().uuid(),
        isActive: z.boolean(),
      }),
    )
    .mutation(({ input }) => toggleDriverStatusForActor(input.id, input.isActive)),

  deleteDriver: transportManagerProcedure
    .input(z.object({ id: z.string().uuid() }))
    .mutation(({ input }) => deleteDriverForActor(input.id)),

  deleteVehicle: transportManagerProcedure
    .input(z.object({ vehicleId: z.string().uuid() }))
    .mutation(({ input }) => deleteVehicleForActor(input.vehicleId)),

  deleteRoute: transportManagerProcedure
    .input(z.object({ routeId: z.string().uuid() }))
    .mutation(({ input }) => deleteRouteForActor(input.routeId)),

  deleteRouteStop: transportManagerProcedure
    .input(z.object({ stopId: z.string().uuid() }))
    .mutation(({ input }) => deleteRouteStopForActor(input.stopId)),

  revokeBusPass: transportManagerProcedure
    .input(
      z.object({
        passId: z.string().uuid(),
        reason: z.string().max(300).optional(),
      }),
    )
    .mutation(({ input }) => revokeBusPassForActor(input.passId, input.reason)),
});
