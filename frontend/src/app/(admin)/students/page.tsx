import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import {
  StudentDirectoryClient,
  type StudentListItem,
} from "./StudentDirectoryClient";

interface StudentsDirectoryResponse {
  schoolClasses: Array<{ id: string; name: string }>;
  mappedStudents: StudentListItem[];
  initialNextCursor: string | null;
}

export default async function StudentsDirectoryPage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, "/students", {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  const { schoolClasses, mappedStudents, initialNextCursor } =
    await serverTrpcQuery<StudentsDirectoryResponse>(
      "students.getDirectoryData",
    );

  return (
    <div className="p-6 space-y-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap justify-between items-center gap-4">
        <div>
          <h1 className="text-3xl font-bold tracking-tight text-gray-900 dark:text-white">
            Student Information System (SIS)
          </h1>
          <p className="text-gray-500 mt-1">
            Search, manage, and view 360-degree operational profiles for all
            students.
          </p>
        </div>
      </div>

      <StudentDirectoryClient
        initialStudents={mappedStudents}
        initialNextCursor={initialNextCursor}
        classes={schoolClasses}
      />
    </div>
  );
}
