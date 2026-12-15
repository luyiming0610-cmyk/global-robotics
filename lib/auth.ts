import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { admin } from "better-auth/plugins";

import { prisma } from "@/lib/prisma";

const secret = process.env.BETTER_AUTH_SECRET;

if (!secret || secret.length < 32) {
  throw new Error("BETTER_AUTH_SECRET must be configured with a strong random value.");
}

const production = process.env.NODE_ENV === "production";
const origin = process.env.BETTER_AUTH_URL ?? (production ? "" : "http://localhost:3000");
const baseURL = URL.canParse(origin) ? new URL(origin) : null;
if (
  !baseURL ||
  baseURL.username ||
  baseURL.password ||
  baseURL.pathname !== "/" ||
  baseURL.search ||
  baseURL.hash ||
  !["http:", "https:"].includes(baseURL.protocol) ||
  (production && baseURL.protocol !== "https:")
) {
  throw new Error("Configure a valid authentication origin with HTTPS in production.");
}

export const auth = betterAuth({
  appName: "Global Robotics",

  baseURL: baseURL.origin,
  trustedOrigins: [baseURL.origin],
  advanced: {
    useSecureCookies: production,
    // Caddy replaces this header with the socket peer. Never read a client
    // supplied forwarded chain or enable this in a direct-exposure topology.
    ipAddress: {
      ipAddressHeaders: process.env.TRUST_PROXY_REAL_IP === "true" ? ["x-real-ip"] : [],
    },
  },
  session: { expiresIn: 8 * 3600, updateAge: 3600, cookieCache: { enabled: false } },

  secret,

  database: prismaAdapter(prisma, {
    provider: "postgresql",
  }),

  emailAndPassword: {
    enabled: true,

    // Admin accounts must not be created
    // through public website registration.
    disableSignUp: true,

    minPasswordLength: 12,
  },

  plugins: [
    admin({
      defaultRole: "user",
      adminRoles: ["admin"],
    }),
  ],
});
