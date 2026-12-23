"use server";

import { serverTrpcMutation, serverTrpcQuery } from "@/lib/serverApiClient";

export async function saveVehicle(data: {
  busNumber: string;
  registrationNumber: string;
  capacity: number;
  make?: string;
  model?: string;
  yearOfManufacture?: number;
  driverName?: string;
  driverLicence?: string;
  driverMobile?: string;
  conductorName?: string;
  conductorMobile?: string;
}) {
  return await serverTrpcMutation<{ success: boolean; vehicle: any }>(
    "transport.saveVehicle",
    data,
  );
}

export async function registerDriver(data: {
  vehicleId: string;
  driverName: string;
  driverLicence: string;
  driverMobile: string;
}) {
  return await serverTrpcMutation<{ success: boolean }>(
    "transport.registerDriver",
    data,
  );
}

export async function getVehicles() {
  return await serverTrpcQuery<any[]>("transport.getVehicles");
}

export async function saveRoute(data: {
  routeName: string;
  routeCode?: string;
  vehicleId?: string;
}) {
  return await serverTrpcMutation<{ success: boolean; route: any }>(
    "transport.saveRoute",
    data,
  );
}

export async function saveRouteStop(data: {
  routeId: string;
  stopName: string;
  stopOrder: number;
  gpsLatitude?: string;
  gpsLongitude?: string;
  estimatedArrivalTime?: string;
}) {
  return await serverTrpcMutation<{ success: boolean; stop: any }>(
    "transport.saveRouteStop",
    data,
  );
}

export async function saveBusPass(data: {
  studentId: string;
  routeId: string;
  routeStopId: string;
  validFrom: string;
  validTo: string;
}) {
  return await serverTrpcMutation<{ success: boolean; passNumber: string }>(
    "transport.saveBusPass",
    data,
  );
}

export async function submitGpsPing(data: {
  vehicleId: string;
  latitude: number;
  longitude: number;
  speed?: number;
}) {
  return await serverTrpcMutation<{
    success: boolean;
    pingId: string | null;
    recordedAt: string;
  }>("transport.submitGpsPing", data);
}

export async function createDriver(data: {
  name: string;
  mobile: string;
  licenceNumber: string;
  vehicleId?: string | undefined;
  email?: string | undefined;
  employeeCode?: string | undefined;
}) {
  return await serverTrpcMutation<{
    success: boolean;
    driverId?: string;
    employeeCode?: string;
    loginEmail?: string;
    defaultPassword?: string;
    message?: string;
  }>("transport.createDriver", data);
}

export async function getDrivers() {
  return await serverTrpcQuery<any[]>("transport.getDrivers");
}

export async function toggleDriverStatus(id: string, isActive: boolean) {
  return await serverTrpcMutation<{ success: boolean }>(
    "transport.toggleDriverStatus",
    { id, isActive },
  );
}

export async function deleteDriver(id: string) {
  return await serverTrpcMutation<{ success: boolean }>(
    "transport.deleteDriver",
    { id },
  );
}
