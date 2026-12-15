import { hasAdminPermission } from "@/lib/admin-permissions";
import { readMedia } from "@/lib/read-media";
import { auth } from "@/lib/auth";

import { prisma } from "@/lib/prisma";

export async function GET(request: Request, { params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  const missing = () => new Response(null, { status: 404, headers });
  if (!/^[a-z\d][a-z\d._-]*\.(?:webp|png|jpe?g|avif)$/i.test(name)) return missing();
  const path = "/product-images/" + name;
  const publicProduct = await prisma.product.findFirst({
    where: {
      isPublished: true,
      isDemo: false,
      OR: [{ imageUrl: path }, { media: { some: { kind: "IMAGE", path } } }],
    },
    select: { id: true },
  });
  if (!publicProduct) {
    const session = await auth.api.getSession({ headers: request.headers });
    if (
      !session ||
      session.user.banned ||
      !hasAdminPermission(session.user.role, "products.manage")
    )
      return missing();
  }
  try {
    const file = await readMedia(path.slice(1));
    const ext = name.split(".").pop()!.toLowerCase();
    return new Response(file, {
      headers: { ...headers, "Content-Type": "image/" + (ext === "jpg" ? "jpeg" : ext) },
    });
  } catch {
    return missing();
  }
}
