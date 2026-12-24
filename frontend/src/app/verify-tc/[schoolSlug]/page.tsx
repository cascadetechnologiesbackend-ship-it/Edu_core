import { notFound } from "next/navigation";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import VerifyTcClient from "./VerifyTcClient";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Verify Transfer Certificate | SchoolMitra ERP",
  description: "Verify the authenticity of an institutional Transfer Certificate issued on SchoolMitra ERP.",
};

export default async function VerifyTcPage({
  params,
  searchParams,
}: {
  params: { schoolSlug: string };
  searchParams?: { h?: string };
}) {
  const school = await serverTrpcQuery<{
    id: string;
    name: string;
    slug: string | null;
  } | null>("account.getPublicSchoolMeta", { schoolSlug: params.schoolSlug });

  if (!school) {
    notFound();
  }

  return (
    <VerifyTcClient
      schoolSlug={school.slug || params.schoolSlug}
      schoolName={school.name}
      {...(searchParams?.h ? { initialHash: searchParams.h } : {})}
    />
  );
}
