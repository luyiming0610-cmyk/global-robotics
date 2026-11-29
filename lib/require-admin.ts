
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { auth } from "@/lib/auth";

/**
 * Server-side administrator access control.
 *
 * Every protected page must validate the
 * current session and administrator role.
 */
export async function requireAdmin() {
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session || session.user.banned) {
    redirect("/admin/login");
  }

  const roles = String(
    session.user.role ?? ""
  )
    .split(",")
    .map((role) => role.trim());

  if (!roles.includes("admin")) {
    redirect("/");
  }

  return session;
}
