import { redirect } from "next/navigation";
import { assertRouteAccess } from "@/lib/routeGuards";

export default async function LibrarianManagePage() {
  await assertRouteAccess("/librarian/manage");
  redirect("/library");
}
