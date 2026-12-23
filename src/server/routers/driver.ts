import { z } from "zod";
import { createTRPCRouter, publicProcedure } from "../trpc";
import {
  driverScanStudentForActor,
  getDriverDashboardForActor,
} from "@/lib/driver/driverService";

export const driverRouter = createTRPCRouter({
  getDashboardData: publicProcedure.query(async () => {
    return await getDriverDashboardForActor();
  }),

  scanStudent: publicProcedure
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
