import { z } from "zod";
import { createTRPCRouter, driverProcedure } from "../trpc";
import {
  driverScanStudentForActor,
  getDriverDashboardForActor,
} from "@/lib/driver/driverService";

export const driverRouter = createTRPCRouter({
  getDashboardData: driverProcedure.query(async () => {
    return await getDriverDashboardForActor();
  }),

  scanStudent: driverProcedure
    .input(
      z.object({
        qrCodeData: z.string().min(1),
        direction: z.enum(["BOARDING", "ALIGHTING"]),
        gpsLat: z.number().nullable().optional(),
        gpsLng: z.number().nullable().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      return await driverScanStudentForActor(input);
    }),
});
