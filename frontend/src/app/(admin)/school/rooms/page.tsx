export const dynamic = "force-dynamic";

import { Metadata } from "next";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { schools } from "@/db/schema";
import { eq } from "drizzle-orm";
import { requireAuth } from "@/lib/serverAuth";
import { assertRouteAccess } from "@/lib/routeGuards";
import { RoomsService } from "@/lib/roomsService";
import { RoomsClient } from "./RoomsClient";

export const metadata: Metadata = {
  title: "Manage School Rooms | SchoolMitra ERP",
  description:
    "Configure school classrooms, laboratories, exam halls, and room capacities.",
};

export default async function SchoolRoomsPage() {
  const ctx = await requireAuth();
  const access = assertRouteAccess(ctx.role, "/school/rooms", {
    id: ctx.userId,
    email: ctx.email,
    ...(ctx.schoolId ? { schoolId: ctx.schoolId } : {}),
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  let schoolId = ctx.schoolId || "";
  if (!schoolId && ctx.role === "SUPER_ADMIN") {
    const activeSchool = await db.query.schools.findFirst({
      where: eq(schools.isActive, true),
      columns: { id: true },
    });
    schoolId = activeSchool?.id || "";
  }

  if (!schoolId) {
    redirect("/login");
  }

  const roomsList = await RoomsService.listRooms(schoolId, {
    includeInactive: true,
  });
  const isWritable = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(
    ctx.role,
  );

  return <RoomsClient initialRooms={roomsList} isWritable={isWritable} />;
}
