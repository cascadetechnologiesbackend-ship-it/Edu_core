import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import DefaulterListClient from "./DefaulterListClient";

export const dynamic = "force-dynamic";

export default async function DefaulterListPage({
  searchParams,
}: {
  searchParams?: Promise<{ classId?: string }> | { classId?: string };
}) {
  const session = await getBackendServerAuth();
  if (!session?.user?.schoolId) {
    redirect("/login");
  }

  const resolvedParams = searchParams ? await Promise.resolve(searchParams) : {};
  const classId = resolvedParams.classId || undefined;

  const data = await serverTrpcQuery<{
    rows: any[];
    classes: Array<{ id: string; displayName: string }>;
    selectedClassId: string;
  }>("fees.getDefaulterListPage", classId ? { classId } : undefined);

  return (
    <DefaulterListClient
      initialRows={data.rows}
      classes={data.classes}
      selectedClassId={data.selectedClassId}
    />
  );
}
