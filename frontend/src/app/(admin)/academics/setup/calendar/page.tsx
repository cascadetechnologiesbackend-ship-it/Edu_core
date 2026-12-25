import { Metadata } from "next";
import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import CalendarClient from "./CalendarClient";

export const metadata: Metadata = {
  title: "Academic Calendar & Terms",
  description:
    "Manage academic terms, vacations, holidays, exam dates, and events.",
};

export default async function AcademicCalendarPage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id || !auth?.user?.schoolId) {
    redirect("/login");
  }

  const isAdmin = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(
    auth.user.role,
  );

  const data = await serverTrpcQuery<{
    activeYearName: string;
    schoolState?: string | null;
    terms: any[];
    events: any[];
  }>("academics.calendar.getPageData");

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <CalendarClient
        initialTerms={data.terms as any}
        initialEvents={data.events as any}
        activeYearName={data.activeYearName}
        schoolState={data.schoolState}
        isAdmin={isAdmin}
      />
    </div>
  );
}
