import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
const lifetime = 90 * 86400;
function signature(payload: string): Buffer {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new Error("Security configuration unavailable");
  return createHmac("sha256", secret)
    .update("traffic-consent-v1:")
    .update(payload)
    .digest()
    .subarray(0, 16);
}
export function issueTrafficToken(now = Date.now()): string {
  const seconds = Math.floor(now / 1000);
  if (seconds < 0 || seconds > 0xffffffff) throw new Error("Invalid clock");
  const payload = "a1" + seconds.toString(16).padStart(8, "0") + randomBytes(11).toString("hex");
  return payload + signature(payload).toString("hex");
}
export function trafficTokenIssuedAt(value: unknown): number | null {
  if (typeof value !== "string" || !/^a1[0-9a-f]{62}$/.test(value)) return null;
  return parseInt(value.slice(2, 10), 16) * 1000;
}
export function validTrafficToken(
  value: unknown,
  now = Date.now(),
  allowExpired = false,
): value is string {
  if (typeof value !== "string" || !/^a1[0-9a-f]{62}$/.test(value)) return false;
  const seconds = parseInt(value.slice(2, 10), 16),
    current = Math.floor(now / 1000);
  if (seconds > current + 60 || (!allowExpired && seconds <= current - lifetime)) return false;
  try {
    return timingSafeEqual(Buffer.from(value.slice(32), "hex"), signature(value.slice(0, 32)));
  } catch {
    return false;
  }
}
