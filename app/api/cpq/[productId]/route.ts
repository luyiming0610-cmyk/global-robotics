import { prisma } from "@/lib/prisma";
import { boundedBody } from "@/lib/bounded-body";
import { consumeBudget, clientSlot } from "@/lib/request-budget";
import { cpqUuid, CpqError } from "@/lib/cpq-configuration";
import { integer, object } from "@/lib/cpq-authoring";
import { publicDefinition, publicPrice } from "@/lib/cpq-public";
const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
export async function GET(
  request: Request,
  { params }: { params: Promise<{ productId: string }> },
) {
  const { productId } = await params;
  if (!cpqUuid(productId)) return json({ configuration: null }, 400);
  try {
    if (!(await consumeBudget(prisma, "cpq:read:" + clientSlot(request), 120, 60)))
      return json({ configuration: null }, 429);
    return json({ configuration: await publicDefinition(prisma, productId) });
  } catch {
    return json({ configuration: null }, 503);
  }
}
export async function POST(
  request: Request,
  { params }: { params: Promise<{ productId: string }> },
) {
  const { productId } = await params;
  if (!cpqUuid(productId)) return json({ price: null }, 400);
  try {
    if (
      request.headers.get("origin") !== new URL(process.env.BETTER_AUTH_URL || request.url).origin
    )
      return json({ price: null }, 403);
    if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json")
      return json({ price: null }, 415);
    if (!(await consumeBudget(prisma, "cpq:price:" + clientSlot(request), 30, 60)))
      return json({ price: null }, 429);
    const body = await boundedBody(request, 8192);
    if (!body) return json({ price: null }, 413);
    const data = object(await body.json(), ["quantity", "configuration"]);
    const quantity = integer(data.quantity, 1, 1000000);
    return json({ price: await publicPrice(productId, quantity, data.configuration) });
  } catch (error) {
    return json(
      { price: null },
      error instanceof CpqError || error instanceof SyntaxError ? 400 : 503,
    );
  }
}
