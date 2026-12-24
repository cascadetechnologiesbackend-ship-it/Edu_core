"use server";
// PUBLIC: Fastify cookie clear & redirect on logout

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { authApi } from "@/lib/apiClient";

export async function logoutAction() {
  try {
    await authApi.logout().catch(() => {});
  } catch {}

  try {
    const cookieStore = cookies();
    cookieStore.set("sm_impersonation", "", {
      path: "/",
      maxAge: 0,
      httpOnly: true,
      sameSite: "lax",
    });
    cookieStore.set("schoolmitra_session", "", {
      path: "/",
      maxAge: 0,
      httpOnly: true,
      sameSite: "lax",
    });
    cookieStore.set("schoolmitra_refresh", "", {
      path: "/api/auth/refresh",
      maxAge: 0,
      httpOnly: true,
      sameSite: "strict",
    });
  } catch {}

  redirect("/login");
}
