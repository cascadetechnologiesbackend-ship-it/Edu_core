import { notFound } from "next/navigation";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import PublicApplyClient from "./PublicApplyClient";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Online Admission Application | SchoolMitra ERP",
  description: "Submit an online student admission application securely via SchoolMitra ERP.",
};

export default async function PublicApplyPage({
  params,
}: {
  params: { schoolSlug: string };
}) {
  const school = await serverTrpcQuery<{
    id: string;
    name: string;
    slug: string | null;
  } | null>("account.getPublicSchoolMeta", { schoolSlug: params.schoolSlug });

  if (!school) notFound();

  return (
    <PublicApplyClient
      schoolName={school.name}
      schoolSlug={school.slug || params.schoolSlug}
    />
  );
}
