import { connection } from "next/server";

export async function GET() {
  await connection();
  return Response.json(
    { status: "alive" },
    { headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" } },
  );
}
