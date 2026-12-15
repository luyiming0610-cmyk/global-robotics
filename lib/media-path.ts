import { lstatSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, sep } from "node:path";

function inside(root: string, path: string) {
  const rel = relative(root, path);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(".." + sep));
}

// Media are runtime files supplied by storage or public/, not server bundle dependencies.
function entry(path: string, directory: boolean) {
  const info = lstatSync(/* turbopackIgnore: true */ path, { throwIfNoEntry: false });
  if (info && (info.isSymbolicLink() || (directory ? !info.isDirectory() : !info.isFile()))) {
    throw new Error("Invalid media location");
  }
  return info;
}

function checked(root: string, key: string) {
  const [folder, filename] = key.split("/");
  entry(root, true);
  const dir = join(/* turbopackIgnore: true */ root, folder);
  entry(dir, true);
  const path = join(/* turbopackIgnore: true */ dir, filename);
  return { path, exists: Boolean(entry(path, false)) };
}

export function mediaPath(key: string, writing = false) {
  const image = /^product-images\/[a-z\d][a-z\d._-]*\.(?:webp|png|jpe?g|avif)$/i.test(key);
  if (!image && !/^product-datasheets\/[a-f\d-]{36}\.pdf$/i.test(key))
    throw new Error("Invalid media key");
  if (/[\r\n]/.test(key)) throw new Error("Invalid media key");

  const project = realpathSync(/* turbopackIgnore: true */ process.cwd());
  let root = join(/* turbopackIgnore: true */ project, "storage-private");
  const configured = process.env.PRIVATE_MEDIA_ROOT;
  if (configured) {
    if (!isAbsolute(configured) || !entry(configured, true))
      throw new Error("Invalid private media root");
    root = realpathSync(/* turbopackIgnore: true */ configured);
    if (inside(project, root) || inside(root, project))
      throw new Error("Invalid private media root");
  } else if ((!image || writing) && process.env.NODE_ENV === "production") {
    throw new Error("Private media root unavailable");
  }

  const privateFile = checked(root, key);
  if (!writing && image && !privateFile.exists) {
    return checked(join(/* turbopackIgnore: true */ project, "public"), key).path;
  }
  return privateFile.path;
}
