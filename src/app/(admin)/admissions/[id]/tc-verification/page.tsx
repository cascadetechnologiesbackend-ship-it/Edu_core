import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import {
  TcVerificationClient,
  type TcVerificationClientProps,
} from "./TcVerificationClient";

type TcVerificationPageResponse =
  | {
      isMidYear: false;
      application: { id: string; applicationNumber: string };
    }
  | {
      isMidYear: true;
      application: TcVerificationClientProps["application"];
      documents: TcVerificationClientProps["documents"];
      releaseNoticeTemplate: string;
    };

export default async function TcVerificationPage({
  params,
}: {
  params: { id: string };
}) {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(
    auth.user.role,
    `/admissions/${params.id}/tc-verification`,
    {
      id: auth.user.id,
      email: auth.user.email,
      schoolId: auth.user.schoolId ?? undefined,
    },
  );
  if (!access.allowed) {
    redirect(access.redirectUrl || "/login");
  }

  let data: TcVerificationPageResponse;
  try {
    data = await serverTrpcQuery<TcVerificationPageResponse>(
      "admissions.getTcVerificationData",
      { applicationId: params.id },
    );
  } catch (err: any) {
    if (String(err?.message || "").toLowerCase().includes("not found")) {
      notFound();
    }
    throw err;
  }

  if (!data.isMidYear) {
    return (
      <div className="p-6 max-w-3xl mx-auto space-y-4">
        <h1 className="text-2xl font-bold text-foreground">
          Verify transfer certificate
        </h1>
        <div className="rounded-2xl border border-border bg-card p-6 space-y-3">
          <p className="text-sm text-muted-foreground">
            Application{" "}
            <strong className="font-mono">
              {data.application.applicationNumber}
            </strong>{" "}
            is not a mid-year transfer application.
          </p>
          <Link
            href={`/admissions/${data.application.id}`}
            prefetch={false}
            className="inline-flex items-center px-4 py-2 rounded-xl bg-[#007AFF] text-white text-xs font-semibold"
          >
            Back to Application →
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto">
      <TcVerificationClient
        application={data.application}
        documents={data.documents}
        releaseNoticeTemplate={data.releaseNoticeTemplate}
        viewerRole={auth.user.role}
      />
    </div>
  );
}
