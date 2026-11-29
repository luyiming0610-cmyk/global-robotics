import { accessSync, constants, lstatSync, realpathSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";

function invalid(name) {
  throw new Error(`Invalid production setting: ${name}`);
}
function httpsOrigin(value, name) {
  if (!URL.canParse(value)) invalid(name);
  const url = new URL(value);
  if (url.protocol !== "https:" || url.username || url.password || url.href !== url.origin + "/") invalid(name);
  return url.origin;
}
function contains(parent, child) {
  const path = relative(parent, child);
  return !path || (!isAbsolute(path) && path !== ".." && !path.startsWith(".." + sep));
}
const env = process.env;
const auth = httpsOrigin(env.BETTER_AUTH_URL, "BETTER_AUTH_URL");
if (env.PUBLIC_SITE_ORIGIN && httpsOrigin(env.PUBLIC_SITE_ORIGIN, "PUBLIC_SITE_ORIGIN") !== auth)
  invalid("PUBLIC_SITE_ORIGIN");
if (env.BUILT_SITE_ORIGIN !== undefined && (env.PUBLIC_SITE_ORIGIN || "") !== env.BUILT_SITE_ORIGIN)
  invalid("PUBLIC_SITE_ORIGIN (build and runtime must match)");
if ((env.BETTER_AUTH_SECRET?.trim().length ?? 0) < 32) invalid("BETTER_AUTH_SECRET");
if (!URL.canParse(env.DATABASE_URL)) invalid("DATABASE_URL");
const db = new URL(env.DATABASE_URL);
if (!["postgresql:", "postgres:"].includes(db.protocol) || !db.hostname || db.pathname.length < 2) invalid("DATABASE_URL");
for (const name of ["PRIVATE_MEDIA_ROOT", "CHROMIUM_PATH"]) {
  try {
    const path = env[name];
    if (!path || !isAbsolute(path)) invalid(name);
    const actual = realpathSync(path);
    if (name === "PRIVATE_MEDIA_ROOT") {
      const project = realpathSync(process.cwd());
      if (!lstatSync(path).isDirectory() || contains(project, actual) || contains(actual, project)) invalid(name);
      accessSync(actual, constants.R_OK);
    } else {
      if (!lstatSync(actual).isFile()) invalid(name);
      accessSync(actual, constants.X_OK);
    }
  } catch { invalid(name); }
}
