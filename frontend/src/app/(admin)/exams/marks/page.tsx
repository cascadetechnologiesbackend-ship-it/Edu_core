import { Metadata } from "next";
import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { withDataPhaseTiming } from "@/lib/serverTiming";
import {
  MarksEntryClient,
  type ComponentCol,
  type StudentRow,
} from "./MarksEntryClient";
import Link from "next/link";
import { ArrowLeft, FileSpreadsheet } from "lucide-react";

export const metadata: Metadata = {
  title: "Scholastic Marks Entry Matrix | SchoolMitra ERP",
  description:
    "Record evaluation scores, component marks, and lock grade submissions",
};

export const dynamic = "force-dynamic";

export default async function MarksAdminPage({
  searchParams,
}: {
  searchParams: {
    examId?: string;
    classId?: string;
    subjectId?: string;
  };
}) {
  const authRes = await getBackendServerAuth();
  if (!authRes?.user?.id || !authRes?.school?.id) redirect("/login");

  const access = assertRouteAccess(authRes.user.role, "/exams/marks", {
    id: authRes.user.id,
    email: authRes.user.email ?? undefined,
    schoolId: authRes.school.id,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await withDataPhaseTiming("/exams/marks", async () => {
    return await serverTrpcQuery<{
      examsList: any[];
      selectedExamId: string;
      classList: any[];
      selectedClassId: string;
      subjectsList: any[];
      selectedSubjectId: string;
      lockInfo: any;
      components: ComponentCol[];
      defaultMaxMarks: number;
      defaultPassingMarks: number;
      students: StudentRow[];
    }>("exams.getMarksAdminPageData", {
      ...(searchParams.examId ? { examId: searchParams.examId } : {}),
      ...(searchParams.classId ? { classId: searchParams.classId } : {}),
      ...(searchParams.subjectId ? { subjectId: searchParams.subjectId } : {}),
    });
  });

  return (
    <div className="space-y-6 max-w-7xl mx-auto p-4 md:p-8">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-border/40 pb-5">
        <div className="flex items-center gap-3">
          <Link
            href="/exams/dashboard"
            className="p-2 rounded-xl bg-card border border-border/40 text-muted-foreground hover:text-white transition"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-400">
                <FileSpreadsheet className="w-5 h-5" />
              </span>
              <h1 className="text-2xl font-bold text-white tracking-tight">
                Marks Entry &amp; Gradebook Matrix
              </h1>
            </div>
            <p className="text-sm text-muted-foreground mt-1">
              Enter component evaluation scores, manage absent/medical exemptions, and lock finalized grades
            </p>
          </div>
        </div>
      </div>

      <MarksEntryClient
        exams={data.examsList}
        selectedExamId={data.selectedExamId}
        classes={data.classList}
        selectedClassId={data.selectedClassId}
        subjects={data.subjectsList}
        selectedSubjectId={data.selectedSubjectId}
        lockInfo={data.lockInfo}
        components={data.components}
        defaultMaxMarks={data.defaultMaxMarks}
        defaultPassingMarks={data.defaultPassingMarks}
        initialStudents={data.students}
        canLockUnlock={true}
      />
    </div>
  );
}
