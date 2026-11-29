
import { consumeBudget, clientSlot } from "@/lib/request-budget";
import { prisma } from "@/lib/prisma";
import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";

/**
 * Global Robotics Authentication API
 *
 * Better Auth handles login, logout,
 * session management and admin operations.
 *
 * Next.js 16 Cache Components:
 * Do not export a runtime route configuration.
 */

const handler = toNextJsHandler(auth);
export const GET = handler.GET;

export async function POST(request: Request) {
  if (new URL(request.url).pathname.replace(/\/+$/, "") === "/api/auth/sign-in/email") {
    try {
      if (!await consumeBudget(prisma, "login:all", 240, 300) ||
          !await consumeBudget(prisma, "login:" + clientSlot(request), 30, 300))
        return new Response(null, { status: 429, headers: { "Retry-After": "300", "Cache-Control": "no-store" } });
    } catch { return new Response(null, { status: 503 }); }
  }
  return handler.POST(request);
}
