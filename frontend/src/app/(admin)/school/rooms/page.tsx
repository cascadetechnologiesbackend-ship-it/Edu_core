export const dynamic = "force-dynamic";

import { Metadata } from "next";
import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { RoomsClient } from "./RoomsClient";
import type { RoomWithUsage } from "./types";

export const metadata: Metadata = {
  title: "Manage School Rooms | SchoolMitra ERP",
  description:
    "Configure school classrooms, laboratories, exam halls, and room capacities.",
};

export default async function SchoolRoomsPage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, "/school/rooms", {
    id: auth.user.id,
    email: auth.user.email,
    ...(auth.user.schoolId ? { schoolId: auth.user.schoolId } : {}),
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const roomsList = await serverTrpcQuery<RoomWithUsage[]>("rooms.list", {
    includeInactive: true,
  });
  const isWritable = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(
    auth.user.role,
  );

  return <RoomsClient initialRooms={roomsList} isWritable={isWritable} />;
}
