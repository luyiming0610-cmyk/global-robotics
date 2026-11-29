import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const result = spawnSync(process.execPath, [require.resolve("next/dist/bin/next"), "build"], {
  stdio: "inherit",
  env: {
    ...process.env,
    NODE_ENV: "production",
    BETTER_AUTH_URL: "https://localhost:3000",
    BETTER_AUTH_SECRET: randomBytes(32).toString("hex"),
    DATABASE_URL: "postgresql://build@127.0.0.1:1/build_only",
  },
});
process.exitCode = result.status ?? 1;
