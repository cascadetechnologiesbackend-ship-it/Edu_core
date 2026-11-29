import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function LibrarianManagePage() {
  const session = await auth();
  assertRouteAccess("/librarian/manage", (session?.user as any)?.role);
  redirect("/library");
}
