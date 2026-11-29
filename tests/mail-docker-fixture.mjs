import { spawn } from "node:child_process";
import { runLoop } from "/app/scripts/mail-loop.mjs";

if (process.argv[2] === "child") {
  process.on("SIGTERM", () => { console.log("CHILD_SIGNAL"); process.exit(0); });
  console.log("CHILD_READY");
  setInterval(() => {}, 1000);
} else {
  const mode = process.argv[2];
  await runLoop({ start: () => {
    const args = mode === "active" ? ["/fixture/mail-docker-fixture.mjs", "child"] : ["-e", "process.exit(0)"];
    const child = spawn(process.execPath, args, { stdio: "inherit" });
    child.on("close", () => console.log("CHILD_EXIT"));
    return child;
  }, delay: async (ms, value, options) => {
    console.log("WAIT_READY");
    return (await import("node:timers/promises")).setTimeout(ms, value, options);
  } });
  console.log("LOOP_EXIT");
}
