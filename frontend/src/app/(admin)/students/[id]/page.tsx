import { notFound, redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import { Student360Client, type Student360Data } from "./Student360Client";

type Student360Response =
  | { found: false }
  | { accessDenied: true }
  | {
      found: true;
      data: Student360Data;
      schoolId: string;
      userRole: string;
      availableClasses: Array<{
        id: string;
        name: string;
        sections?: Array<{ id: string; name: string }>;
      }>;
      availableYears: Array<{ id: string; label: string }>;
    };

export default async function StudentProfilePage({
  params,
}: {
  params: { id: string };
}) {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, `/students/${params.id}`, {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const res = await serverTrpcQuery<Student360Response>("students.get360", {
    studentId: params.id,
  });

  if ("found" in res && !res.found) {
    notFound();
  }

  if ("accessDenied" in res && res.accessDenied) {
    return (
      <div className="p-12 max-w-lg mx-auto text-center space-y-4">
        <div className="text-4xl">🔒</div>
        <h2 className="text-xl font-bold text-gray-900 dark:text-white">
          Access Denied
        </h2>
        <p className="text-sm text-gray-500">
          You are not assigned to this student's class or subjects.
        </p>
      </div>
    );
  }

  if (!("data" in res)) {
    notFound();
  }

  return (
    <div className="p-6">
      <Student360Client
        data={res.data}
        schoolId={res.schoolId}
        userRole={res.userRole}
        availableClasses={res.availableClasses}
        availableYears={res.availableYears}
      />
    </div>
  );
}
