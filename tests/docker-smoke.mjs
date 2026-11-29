import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const image = process.argv[2];
assert.ok(image, "Pass the locally built application image");
const run = "gr-smoke-" + randomUUID();
const pg = run + "-db", web = run + "-web";
const data = run + "-data", media = run + "-media";
const label = "robotics.smoke=" + run;
const password = randomBytes(32).toString("hex");
const env = { ...process.env, POSTGRES_USER: "fixture", POSTGRES_DB: "fixture", POSTGRES_PASSWORD: password,
  DATABASE_URL: "postgresql://fixture:" + password + "@db:5432/fixture", BETTER_AUTH_URL: "https://localhost",
  BETTER_AUTH_SECRET: randomBytes(32).toString("hex"), FIXTURE_LOGIN: randomUUID(),
  FIXTURE_TOKEN: randomBytes(32).toString("base64url") };
const pgImage = "postgres:17-bookworm";
const probe = readFileSync(new URL("./docker-probe.mjs", import.meta.url), "utf8");
const resources = [];

function docker(args, input) {
  const result = spawnSync("docker", args, { env, input, encoding: "utf8", timeout: 120000, windowsHide: true });
  // Do not echo Docker inspect output, fixture credentials or database diagnostics.
  if (result.status !== 0) throw new Error("Docker " + args.slice(0, 2).join(" ") + " failed");
  return result.stdout.trim();
}
function resourceOwner(kind, name) {
  const format = kind === "container" ? "{{json .Config.Labels}}" : "{{json .Labels}}";
  return JSON.parse(docker([kind, "inspect", "--format", format, name]))?.["robotics.smoke"];
}
function own(kind, name, args) {
  try { docker(args); }
  catch (error) {
    // A failed start can still leave a named container behind.
    const listed = docker([kind, "ls", ...(kind === "container" ? ["-a"] : []),
      "--filter", "label=" + label, "--format", kind === "container" ? "{{.Names}}" : "{{.Name}}"]);
    if (listed.split(/\r?\n/).includes(name)) resources.push({ kind, name });
    throw error;
  }
  resources.push({ kind, name });
}
function clean() {
  let failed = false;
  for (const {kind,name} of resources.splice(0).reverse()) {
    try {
      assert.equal(resourceOwner(kind,name), run);
      docker([kind, "rm", ...(kind === "container" ? ["-f"] : []), name]);
    } catch { console.error("Inspect remaining " + kind + ": " + name); failed = true; }
  }
  if (failed) process.exitCode = 1;
}
process.once("exit", clean);
for (const signal of ["SIGINT","SIGTERM"]) process.once(signal, () => process.exit(1));
async function ready(check, name) {
  for (let i = 0; i < 50; i++) {
    try { check(); return; } catch { await delay(1000); }
  }
  throw new Error(name + " did not become ready");
}
function checkWeb() {
  return ready(() => docker(["exec",web,"node","-e","fetch('http://localhost:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]), "Application");
}
function runProbe(phase) {
  const result = spawnSync("docker", ["exec","-i","-e","FIXTURE_LOGIN","-e","FIXTURE_TOKEN",web,"node","--require","tsx/cjs","--input-type=module","-",phase],
    { env, input:probe, encoding:"utf8", windowsHide:true, timeout:60000 });
  if (result.status !== 0) {
    const step = result.stderr?.match(/FAILED: ([a-z ]{1,50})/)?.[1] || phase;
    throw new Error("Container verification failed at " + step);
  }
}

try {
  const endpoint = env.DOCKER_HOST || docker(["context","inspect","--format","{{.Endpoints.docker.Host}}"]);
  assert.match(endpoint,/^(unix:\/\/\/|npipe:\/\/\/\/\.\/pipe\/)/, "Local Docker engine required");
  assert.equal(docker(["info","--format","{{.OSType}}"]), "linux");
  own("network",run,["network","create","--internal","--label",label,run]);
  for (const volume of [data,media]) own("volume",volume,["volume","create","--label",label,volume]);
  own("container",pg,["run","-d","--name",pg,"--network",run,"--network-alias","db","--label",label,
    "-e","POSTGRES_USER","-e","POSTGRES_DB","-e","POSTGRES_PASSWORD","-v",data+":/var/lib/postgresql/data",pgImage]);
  const pgReady = () => ready(() => docker(["exec",pg,"pg_isready","-h","127.0.0.1","-U","fixture","-d","fixture"]), "PostgreSQL");
  await pgReady();
  docker(["run","--rm","--network","none","-v",media+":/media","--entrypoint","sh",pgImage,"-ec",
    "mkdir /media/product-images && printf %s iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGMQ0HIGAADLAH6sE/4NAAAAAElFTkSuQmCC | base64 -d > /media/product-images/probe.png && chmod 644 /media/product-images/probe.png"]);
  own("container",web,["run","-d","--init","--shm-size=256m","--security-opt","no-new-privileges=true",
    "--security-opt","seccomp=./deploy/chromium-seccomp.json","--name",web,"--label",label,"--network",run,
    "-e","DATABASE_URL","-e","BETTER_AUTH_URL","-e","BETTER_AUTH_SECRET","-v",media+":/srv/media:ro",image]);
  await checkWeb();
  docker(["exec",web,"./node_modules/.bin/prisma","migrate","deploy"]);
  runProbe("seed");
  console.log("Next.js, PostgreSQL migrations, Better Auth and private media passed");
  docker(["restart",pg]); await pgReady();
  docker(["restart",web]); await checkWeb();
  runProbe("restart");
  console.log("PostgreSQL records and private media survived restart");
  runProbe("pdf");
  console.log("Approved quotation download rendered a Chromium PDF");
} finally { clean(); }

