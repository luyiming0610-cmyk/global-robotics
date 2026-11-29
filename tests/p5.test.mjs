import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { boundedBody } = require("../lib/bounded-body.ts");
const { mediaPath } = require("../lib/media-path.ts");

test("production authentication validates HTTPS without exposing invalid input", () => {
  for (const [origin,allowed] of [["http://localhost:3000",false],["invalid value",false],["https://localhost:3000",true]]) {
    const result = spawnSync(process.execPath,["--require","tsx/cjs","-e","require('./lib/auth.ts')"], {
      env:{...process.env,NODE_ENV:"production",BETTER_AUTH_URL:origin,BETTER_AUTH_SECRET:crypto.randomUUID(),
        DATABASE_URL:"postgresql://fixture@127.0.0.1:1/unreachable"},encoding:"utf8",
    });
    assert.equal(result.status === 0,allowed);
    if (!allowed) assert.match(result.stderr,/Configure a valid authentication origin/);
  }
});

test("streamed body is capped without trusting Content-Length", async () => {
  for (const headers of [{},{"Content-Length":"1"}]) {
    let cancelled = false;
    const body = new ReadableStream({
      pull(controller) { controller.enqueue(new Uint8Array(8)); },
      cancel() { cancelled = true; },
    });
    const request = new Request("http://localhost",{method:"POST",body,headers,duplex:"half"});
    assert.equal(await boundedBody(request,12),null);
    assert.ok(cancelled);
  }
});

test("private media roots and existing directory links cannot escape storage", () => {
  const temp = mkdtempSync(path.join(tmpdir(),"robotics-p5-media-"));
  const previous = process.env.PRIVATE_MEDIA_ROOT;
  try {
    const root = path.join(temp,"volume");
    const other = path.join(temp,"other");
    mkdirSync(root); mkdirSync(other);
    process.env.PRIVATE_MEDIA_ROOT = root;
    const folder = path.join(root,"product-images");
    const key = "product-images/check.webp";
    assert.equal(mediaPath(key,true),path.join(folder,"check.webp"));
    assert.throws(()=>mediaPath("../check.webp"));
    writeFileSync(path.join(other,"check.webp"),"fixture");
    symlinkSync(other,folder,process.platform === "win32" ? "junction" : "dir");
    assert.throws(()=>mediaPath(key),/Invalid media location/);
    process.env.PRIVATE_MEDIA_ROOT = process.cwd();
    assert.throws(()=>mediaPath(key),/Invalid private media root/);
  } finally {
    if (previous === undefined) delete process.env.PRIVATE_MEDIA_ROOT;
    else process.env.PRIVATE_MEDIA_ROOT=previous;
    rmSync(temp,{recursive:true,force:true,maxRetries:3});
  }
});
