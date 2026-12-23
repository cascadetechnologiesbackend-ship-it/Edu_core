import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { serverTrpcQuery } from "@/lib/serverApiClient";
import { PublicResultPortalClient } from "./PublicResultPortalClient";

interface PublicResultsPageProps {
  params: { slug: string };
}

export async function generateMetadata({
  params,
}: PublicResultsPageProps): Promise<Metadata> {
  const school = await serverTrpcQuery<{
    id: string;
    name: string;
    slug: string | null;
  } | null>("account.getPublicSchoolMeta", { schoolSlug: params.slug }).catch(() => null);

  if (!school) {
    return {
      title: "Results Not Found | SchoolMitra ERP",
    };
  }

  return {
    title: `${school.name} - Official Examination Results`,
    description: `Official public examination results, marksheets, and topper honors board for ${school.name}`,
  };
}

export default async function PublicResultsPage({
  params,
}: PublicResultsPageProps) {
  const data = await serverTrpcQuery<{
    school: { id: string; name: string; code: string; address: string | null };
    setups: Array<{ id: string; name: string; isActive: boolean }>;
    defaultSetupId: string;
    toppers: Array<{
      rank: number;
      studentName: string;
      className: string;
      percentage: number;
      overallGrade: string;
    }>;
    isToppersEnabled: boolean;
  } | null>("account.getPublicResultsPageData", { slug: params.slug });

  if (!data) {
    notFound();
  }

  return (
    <PublicResultPortalClient
      slug={params.slug}
      school={data.school}
      setups={data.setups}
      defaultSetupId={data.defaultSetupId}
      toppers={data.toppers}
      isToppersEnabled={data.isToppersEnabled}
    />
  );
}
