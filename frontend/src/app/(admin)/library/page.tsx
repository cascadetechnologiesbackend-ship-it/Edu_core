import { Metadata } from "next";
import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import LibraryClientTabs from "./LibraryClientTabs";

export const metadata: Metadata = {
  title: "Library Management | SchoolMitra",
};

export const dynamic = "force-dynamic";

export default async function LibraryPage() {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, "/library", {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const data = await withDataPhaseTiming("/library", async () => {
    return await serverTrpcQuery<{
      booksList: any[];
      membersList: any[];
      issuesList: any[];
      studentsList: any[];
      staffList: any[];
      role: string;
      userId: string;
    }>("library.getPageData");
  });

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight text-gray-900 dark:text-white">
          Library Management
        </h1>
        <p className="text-gray-500 mt-1">
          Catalog books, issue member cards, and track checkout transactions.
        </p>
      </div>

      <LibraryClientTabs
        booksList={data.booksList}
        membersList={data.membersList}
        issuesList={data.issuesList}
        studentsList={data.studentsList}
        staffList={data.staffList}
        role={data.role}
        userId={data.userId}
      />
    </div>
  );
}
