import { notFound } from "next/navigation";
import { db } from "@/db";
import { schools } from "@/db/schema";
import { eq } from "drizzle-orm";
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
  const school = await db.query.schools.findFirst({
    where: eq(schools.slug, params.schoolSlug),
    columns: { name: true, slug: true },
  });

  if (!school) notFound();

  return (
    <PublicApplyClient
      schoolName={school.name}
      schoolSlug={school.slug || params.schoolSlug}
    />
  );
}
