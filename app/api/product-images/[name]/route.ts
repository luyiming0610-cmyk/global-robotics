import { readFile } from "node:fs/promises";
import { auth } from "@/lib/auth";
import { mediaPath } from "@/lib/media-path";
import { prisma } from "@/lib/prisma";

export async function GET(request: Request, { params }: { params: Promise<{name: string}> }) {
  const { name } = await params;
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  const missing = () => new Response(null, { status: 404, headers });
  if (!/^[a-z\d][a-z\d._-]*\.(?:webp|png|jpe?g|avif)$/i.test(name)) return missing();
  const path = "/product-images/" + name;
  const publicProduct = await prisma.product.findFirst({ where: { isPublished: true, isDemo: false,
    OR: [{ imageUrl: path }, { media: { some: { kind: "IMAGE", path } } }] }, select: { id: true } });
  if (!publicProduct) {
    const session = await auth.api.getSession({ headers: request.headers });
    if (!session || session.user.banned || !String(session.user.role).split(",").some(r => r.trim() === "admin")) return missing();
  }
  try {
    const file = await readFile(mediaPath(path.slice(1)));
    const ext = name.split(".").pop()!.toLowerCase();
    return new Response(new Uint8Array(file), { headers: { ...headers, "Content-Type": "image/" + (ext === "jpg" ? "jpeg" : ext) } });
  } catch { return missing(); }
}
