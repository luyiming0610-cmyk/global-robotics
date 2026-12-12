
import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import {
  PrismaClient,
  Prisma,
} from "../generated/prisma/client";

import { products as demoProducts } from "../data/products";

/**
 * Global Robotics
 * Demo Product Catalog Import / Enrichment
 *
 * - Local development database only
 * - Does not delete records
 * - Does not overwrite manually edited basics
 * - Does not modify published records
 * - Does not publish demonstration products
 */

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is missing.");
}

const databaseUrl = new URL(connectionString);

const allowedHosts = ["127.0.0.1", "localhost"];

if (
  !allowedHosts.includes(databaseUrl.hostname) ||
  databaseUrl.pathname !== "/global_robotics_dev"
) {
  throw new Error(
    "Import blocked: local global_robotics_dev only."
  );
}

const startupOptions = databaseUrl.searchParams.get("options") ?? process.env.PGOPTIONS;
databaseUrl.searchParams.set(
  "options",
  [startupOptions, "-c TimeZone=UTC"].filter(Boolean).join(" ")
);
const adapter = new PrismaPg({
  connectionString: databaseUrl.toString(),
});

const prisma = new PrismaClient({
  adapter,
});

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(
    JSON.stringify(value)
  ) as Prisma.InputJsonValue;
}

async function main() {
  console.log("");
  console.log("=======================================");
  console.log(" Global Robotics - Catalog Enrichment");
  console.log("=======================================");
  console.log("");

  let created = 0;
  let enriched = 0;
  let unchanged = 0;
  let skipped = 0;

  const modelCodes = demoProducts.map(
    (product) => product.model
  );

  const slugs = demoProducts.map(
    (product) => product.slug
  );

  if (
    new Set(modelCodes).size !== modelCodes.length ||
    new Set(slugs).size !== slugs.length
  ) {
    throw new Error(
      "Duplicate models or slugs in demonstration data."
    );
  }

  for (const product of demoProducts) {
    if (
      !product.model ||
      !product.name ||
      !product.slug ||
      !product.category
    ) {
      throw new Error(
        "Invalid demonstration product data."
      );
    }
  }

  for (const product of demoProducts) {
    const existing = await prisma.product.findUnique({
      where: {
        modelCode: product.model,
      },
    });

    // A new product receives all catalog details.
    if (!existing) {
      const slugConflict =
        await prisma.product.findUnique({
          where: {
            slug: product.slug,
          },
        });

      if (slugConflict) {
        console.log(
          `SKIPPED ${product.model}: slug is already used.`
        );

        skipped++;
        continue;
      }

      await prisma.product.create({
        data: {
          name: product.name,
          modelCode: product.model,
          slug: product.slug,
          category: product.category,
          shortDescription:
            product.shortDescription,

          description: product.description,
          applications: toJson(
            product.applications
          ),
          highlights: toJson(
            product.highlights
          ),
          specifications: toJson(
            product.specifications
          ),

          ...(product.technicalAttributes
            ? {
                technicalAttributes: toJson(
                  product.technicalAttributes
                ),
              }
            : {}),

          visual: product.visual,
          featured: product.featured,
          isDemo: true,
          isPublished: false,
        },
      });

      created++;

      console.log(`CREATED ${product.model}`);

      continue;
    }

    // Avoid changing an unrelated product
    // with the same model code.
    if (existing.slug !== product.slug) {
      console.log(
        `SKIPPED ${product.model}: stored slug differs.`
      );

      skipped++;
      continue;
    }

    // Published records must not be altered
    // by a demonstration-data import script.
    if (existing.isPublished) {
      console.log(
        `SKIPPED ${product.model}: already published.`
      );

      skipped++;
      continue;
    }

    const updates: Prisma.ProductUpdateInput = {};

    // Only fill information that is missing.
    if (!existing.description) {
      updates.description = product.description;
    }

    if (existing.applications === null) {
      updates.applications = toJson(
        product.applications
      );
    }

    if (existing.highlights === null) {
      updates.highlights = toJson(
        product.highlights
      );
    }

    if (existing.specifications === null) {
      updates.specifications = toJson(
        product.specifications
      );
    }

    if (
      existing.technicalAttributes === null &&
      product.technicalAttributes
    ) {
      updates.technicalAttributes = toJson(
        product.technicalAttributes
      );
    }

    if (!existing.visual) {
      updates.visual = product.visual;
    }

    // Set featured only during initial
    // content enrichment.
    if (
      existing.description === null &&
      !existing.isDemo
    ) {
      updates.featured = product.featured;
    }

    if (!existing.isDemo) {
      updates.isDemo = true;
    }

    if (Object.keys(updates).length === 0) {
      unchanged++;

      console.log(
        `UNCHANGED ${product.model}`
      );

      continue;
    }

    await prisma.product.update({
      where: {
        id: existing.id,
      },
      data: updates,
    });

    enriched++;

    console.log(
      `ENRICHED ${product.model}`
    );
  }

  const storedProducts =
    await prisma.product.findMany({
      where: {
        modelCode: {
          in: modelCodes,
        },
      },
      select: {
        modelCode: true,
        description: true,
        specifications: true,
        isDemo: true,
        isPublished: true,
      },
      orderBy: {
        modelCode: "asc",
      },
    });

  console.log("");
  console.log("Verification:");

  for (const product of storedProducts) {
    const specCount = Array.isArray(
      product.specifications
    )
      ? product.specifications.length
      : 0;

    console.log(
      [
        product.modelCode,
        `Specifications: ${specCount}`,
        `Description: ${
          product.description ? "YES" : "NO"
        }`,
        `Demo: ${product.isDemo}`,
        `Published: ${product.isPublished}`,
      ].join(" | ")
    );
  }

  const totalProducts =
    await prisma.product.count();

  console.log("");
  console.log("=======================================");
  console.log(`Created: ${created}`);
  console.log(`Enriched: ${enriched}`);
  console.log(`Unchanged: ${unchanged}`);
  console.log(`Skipped: ${skipped}`);
  console.log(`Total database products: ${totalProducts}`);
  console.log("=======================================");
  console.log("");
  console.log("Catalog enrichment completed.");
  console.log("No products were published.");
}

main()
  .catch((error: unknown) => {
    console.error(
      "Catalog enrichment failed:",
      error
    );

    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
