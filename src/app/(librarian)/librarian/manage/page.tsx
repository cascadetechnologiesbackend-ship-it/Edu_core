import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuard";

export default async function LibrarianManagePage() {
  await assertRouteAccess("/librarian/manage");
  redirect("/library");
}
