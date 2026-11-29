
"use client";

import { createAuthClient } from "better-auth/react";

/**
 * Browser-side authentication client.
 *
 * The authentication server is hosted
 * on the same origin as the website.
 */
export const authClient = createAuthClient();
