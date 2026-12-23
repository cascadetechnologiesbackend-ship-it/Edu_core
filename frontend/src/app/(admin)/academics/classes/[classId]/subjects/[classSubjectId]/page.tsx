import { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import SubjectWorkspaceClient from "./SubjectWorkspaceClient";

export async function generateMetadata({
  params,
}: {
  params: { classId: string; classSubjectId: string };
}): Promise<Metadata> {
  try {
    const data = await serverTrpcQuery<any>(
      "academics.classSetup.getSubjectWorkspacePageData",
      {
        classId: params.classId,
        classSubjectId: params.classSubjectId,
      },
    );
    return {
      title: data?.cs
        ? `${data.cs.subject.name} (${data.cs.class.displayName}) — Subject Workspace`
        : "Subject Workspace",
    };
  } catch {
    return { title: "Subject Workspace" };
  }
}

export default async function SubjectWorkspacePage({
  params,
}: {
  params: { classId: string; classSubjectId: string };
}) {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id || !auth?.user?.schoolId) {
    redirect("/login");
  }

  const role = auth.user.role;
  const isAdmin = ["SUPER_ADMIN", "SCHOOL_ADMIN", "PRINCIPAL"].includes(role);
  const isTeacher = role === "TEACHER";

  let data: any = null;
  try {
    data = await serverTrpcQuery<any>(
      "academics.classSetup.getSubjectWorkspacePageData",
      {
        classId: params.classId,
        classSubjectId: params.classSubjectId,
      },
    );
  } catch (err: any) {
    if (isTeacher && err?.message?.includes("Access Denied")) {
      redirect(`/academics/classes/${params.classId}`);
    }
    throw err;
  }

  if (!data?.cs) {
    notFound();
  }

  const cs = data.cs;
  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <SubjectWorkspaceClient
        classSubjectId={cs.id}
        classId={cs.classId}
        subjectId={cs.subjectId}
        className={cs.class.displayName}
        subjectName={cs.subject.name}
        subjectCode={cs.subject.code}
        leadTeacherEmail={data.leadTeacherDisplay}
        initialLeadTeacherId={cs.assignedTeacherId ?? null}
        sections={cs.class.sections.map((s: any) => ({
          id: s.id,
          name: s.name,
        }))}
        sectionTeachers={data.sectionTeachers as any}
        initialUnits={data.units as any}
        initialLessonPlans={data.lessons as any}
        initialAssignments={data.subjectAssignments as any}
        initialAssessments={data.subjectAssessments as any}
        initialProgress={data.initialProgress}
        allTeachers={data.allTeachers}
        teachersError={data.teachersError}
        diagnostics={data.diagnostics}
        isAdmin={isAdmin}
        isTeacher={isTeacher}
        userId={auth.user.id}
      />
    </div>
  );
}
