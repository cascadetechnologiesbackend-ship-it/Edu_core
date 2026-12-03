import { notFound } from "next/navigation";
import { db } from "@/db";
import { schools } from "@/db/schema";
import { eq } from "drizzle-orm";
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
  const school = await db.query.schools.findFirst({
    where: eq(schools.slug, params.schoolSlug),
    columns: { id: true, name: true, slug: true },
  });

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
