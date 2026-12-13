// Test fixture only. Never imported by the production scheduler.
import { withIdempotentEffect } from "../lib/scheduler-idempotency.mjs";
export async function fixtureEffect(context, operationKey, { fail = false } = {}) {
  return withIdempotentEffect(context, {
    operationKey,
    async reserve(client, identity) {
      const result = await client.query(`INSERT INTO p229_effects (job_key, operation_key)
        VALUES ($1, $2) ON CONFLICT (job_key, operation_key) DO NOTHING RETURNING operation_key`,
      [identity.jobKey, identity.operationKey]);
      return result.rowCount === 1;
    },
    async apply(client) {
      const result = await client.query("UPDATE p229_counter SET value=value+1 WHERE id=1");
      if (result.rowCount !== 1) throw new Error("Fixture counter missing");
      if (fail) throw new Error("Synthetic application failure");
    },
  });
}
