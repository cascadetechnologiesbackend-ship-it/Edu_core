"use server";
// PUBLIC: NextAuth sign-out — safe without pre-existing session and does not access tenant data

import { signOut } from "@/lib/auth";
import { cookies } from "next/headers";

export async function logoutAction() {
  try {
    cookies().set("sm_impersonation", "", {
      path: "/",
      maxAge: 0,
      httpOnly: true,
      sameSite: "lax",
    });
  } catch {}
  await signOut({ redirectTo: "/login" });
}
