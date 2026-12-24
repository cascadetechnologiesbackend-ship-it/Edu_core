"use server";

import { revalidatePath } from "next/cache";
import { serverTrpcMutation } from "@/lib/serverApiClient";

export interface DriverScanPayload {
  qrCodeData: string;
  direction: "BOARDING" | "ALIGHTING";
  gpsLat?: number | null;
  gpsLng?: number | null;
}

export interface DriverScanResponse {
  success: boolean;
  studentName?: string;
  className?: string;
  stopName?: string;
  direction?: "BOARDING" | "ALIGHTING";
  scannedAt?: string;
  error?: string;
  absentCrossCheckTriggered?: boolean;
}

export async function driverScanStudent(
  payload: DriverScanPayload,
): Promise<DriverScanResponse> {
  try {
    const res = await serverTrpcMutation<DriverScanResponse>(
      "driver.scanStudent",
      payload,
    );
    if (res.success) {
      revalidatePath("/parent/dashboard");
      revalidatePath("/parent/bus");
    }
    return res;
  } catch (error: any) {
    return {
      success: false,
      error: error?.message || "Failed to process boarding scan.",
    };
  }
}
