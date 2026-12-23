import { redirect } from "next/navigation";
import { getBackendServerAuth, serverTrpcQuery } from "@/lib/serverApiClient";
import { assertRouteAccess } from "@/lib/routeGuards";
import StreamsClient from "./StreamsClient";

export const dynamic = "force-dynamic";

export default async function StreamsPage() {
  const auth = await getBackendServerAuth();
  if (!auth?.user?.id) {
    redirect("/login");
  }

  const access = assertRouteAccess(auth.user.role, "/academics/streams", {
    id: auth.user.id,
    email: auth.user.email,
    schoolId: auth.user.schoolId ?? undefined,
  });
  if (!access.allowed) redirect(access.redirectUrl || "/login");

  const data = await serverTrpcQuery<{
    streams: any[];
    subjectRows: any[];
  }>("academics.streams.getPageData");

  return (
    <StreamsClient
      initialStreams={data.streams}
      subjects={data.subjectRows}
    />
  );
}
