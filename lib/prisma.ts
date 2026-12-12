
import { PrismaClient } from "@/generated/prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";

/**
 * Global Robotics database client.
 *
 * Reuse the Prisma Client instance during
 * Next.js development hot reloads.
 *
 * Database access must remain server-side.
 */

const globalForPrisma = globalThis as unknown as {
  prisma?: PrismaClient;
};

function createPrismaClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;

  if (!connectionString) {
    throw new Error(
      "DATABASE_URL is missing from the server environment."
    );
  }

  // Keep PostgreSQL session timestamps independent of the server timezone.
  const databaseUrl = new URL(connectionString);
  const startupOptions = databaseUrl.searchParams.get("options");
  databaseUrl.searchParams.set(
    "options",
    [startupOptions, "-c TimeZone=UTC"].filter(Boolean).join(" ")
  );
  const adapter = new PrismaPg({
    connectionString: databaseUrl.toString(),
  });

  return new PrismaClient({
    adapter,
  });
}

export const prisma =
  globalForPrisma.prisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
