export const dynamic = "force-dynamic";

import React from "react";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import DriverDashboardClient from "./DriverDashboardClient";
import { Bus, AlertCircle } from "lucide-react";

export default async function DriverDashboardPage() {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id) {
    redirect("/login");
  }

  const data = await serverTrpcQuery<{
    role: string;
    driverExists: boolean;
    decryptedDriver: {
      id: string;
      name: string;
      licence: string;
      mobile: string;
    } | null;
    assignedVehicle: any;
    assignedRoute: any;
    stops: any[];
  }>("driver.getDashboardData");

  if (!data.driverExists || !data.assignedVehicle || !data.assignedRoute) {
    const driverName = data.decryptedDriver?.name || authRes.user.name || "Driver";

    return (
      <div
        data-testid="driver-setup-missing-card"
        className="rounded-2xl border border-amber-500/20 bg-slate-900/90 p-6 sm:p-8 text-center max-w-lg mx-auto mt-8 shadow-xl space-y-5"
      >
        <div className="w-14 h-14 rounded-2xl bg-amber-500/10 text-amber-400 mx-auto flex items-center justify-center border border-amber-500/20">
          <Bus className="w-7 h-7" />
        </div>
        <div className="space-y-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-amber-500/10 text-amber-300 border border-amber-500/20">
            <AlertCircle className="w-3.5 h-3.5" /> Transport Allocation Pending
          </span>
          <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
            No Vehicle or Route Assigned
          </h2>
          <p className="text-slate-400 text-sm leading-relaxed">
            {!data.driverExists
              ? "Your account is not linked to an active driver profile in this school. Please contact the Transport Operations Office to register your commercial driving licence and mobile number."
              : !data.assignedVehicle
                ? `Your driver profile is registered (${driverName}), but no transit vehicle is currently assigned to you.`
                : `Vehicle ${data.assignedVehicle.busNumber} is assigned, but no active transit route is linked to it.`}
          </p>
        </div>
        <div className="pt-2 border-t border-slate-800 text-xs text-slate-500">
          Contact Transport Operations Office or your School Administrator to complete allocation.
        </div>
        {(authRes.user.role === "SUPER_ADMIN" ||
          authRes.user.role === "SCHOOL_ADMIN" ||
          authRes.user.role === "TRANSPORT_MANAGER") && (
          <div className="pt-2">
            <Link
              href="/transport"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-medium text-xs transition min-h-[38px]"
            >
              Open Transport Management Console
            </Link>
          </div>
        )}
      </div>
    );
  }

  return (
    <DriverDashboardClient
      driver={data.decryptedDriver!}
      vehicle={data.assignedVehicle}
      route={data.assignedRoute}
      stops={data.stops}
    />
  );
}
