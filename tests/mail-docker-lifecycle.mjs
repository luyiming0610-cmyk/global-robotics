import { execFileSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import path from "node:path";
import assert from "node:assert/strict";

const image = process.argv[2];
if (!image) throw new Error("A local test image is required");
const fixture = path.resolve("tests/mail-docker-fixture.mjs");
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", timeout: 30000 }).trim();
for (const mode of ["waiting", "active"]) {
  const name = `robotics-mail-${mode}-${process.pid}`;
  let created = false;
  try {
    docker("run", "-d", "--name", name, "--network", "none", "--read-only", "--init", "--no-healthcheck",
      "--mount", `type=bind,src=${fixture},dst=/fixture/mail-docker-fixture.mjs,readonly`,
      "--entrypoint", "node", image, "/fixture/mail-docker-fixture.mjs", mode);
    created = true;
    const ready = mode === "active" ? "CHILD_READY" : "WAIT_READY";
    let logs = "";
    for (let i = 0; i < 100; i++) {
      logs = docker("logs", name);
      if (logs.includes(ready)) break;
      assert.equal(docker("inspect", "--format", "{{.State.Running}}", name), "true", `container exited: ${logs}`);
      await sleep(100);
    }
    assert.ok(logs.includes(ready), `missing ${ready}: ${logs}`);
    const start = Date.now();
    docker("stop", "-t", "5", name);
    const elapsed = Date.now() - start;
    logs = docker("logs", name);
    assert.equal(docker("inspect", "--format", "{{.State.ExitCode}}", name), "0", logs);
    assert.ok(logs.includes("LOOP_EXIT") && logs.includes("CHILD_EXIT"), logs);
    if (mode === "active") assert.ok(logs.includes("CHILD_SIGNAL"), logs);
    console.log(`${mode}: PASS ${elapsed}ms ${logs.replaceAll("\n", " ")}`);
  } finally {
    if (created) docker("rm", "-f", name);
  }
}
