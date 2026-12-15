import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { mediaPath } from "./media-path";

export async function readMedia(key: string) {
  const file = await open(
    /* turbopackIgnore: true */ mediaPath(key),
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const pdf = key.startsWith("product-datasheets/");
    const { size } = await file.stat();
    if (!size || size > (pdf ? 8 : 5) * 1024 * 1024) throw new Error("Invalid media size");
    const bytes = Buffer.alloc(size);
    let offset = 0;
    while (offset < size) {
      const { bytesRead } = await file.read(bytes, offset, size - offset, offset);
      if (!bytesRead) throw new Error("Incomplete media");
      offset += bytesRead;
    }
    const head = bytes.subarray(0, 32).toString("latin1");
    const extension = key.split(".").at(-1)?.toLowerCase();
    const valid = pdf
      ? /^%PDF-(?:1\.[0-7]|2\.0)/.test(head) && bytes.subarray(-1024).includes("%%EOF")
      : extension === "png"
        ? bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))
        : extension === "webp"
          ? head.startsWith("RIFF") && head.slice(8, 12) === "WEBP"
          : extension === "avif"
            ? head.slice(4, 8) === "ftyp" && /avi[fs]/.test(head.slice(8))
            : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
    if (!valid) throw new Error("Invalid media format");
    return new Uint8Array(bytes);
  } finally {
    await file.close();
  }
}
