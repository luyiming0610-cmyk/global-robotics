import { existsSync, statSync } from "node:fs";
import { mediaPath } from "./media-path";
import { PRODUCT_CATEGORIES } from "@/types/product";

type Specification = {
  label: string;
  value: string;
};

type ProductInput = {
  name: string;
  modelCode: string;
  slug: string;
  category: string;
  shortDescription: string | null;
  description: string | null;
  applications: string[];
  highlights: string[];
  specifications: Specification[];
  imageUrl: string | null;
  featured: boolean;
};

type PublicationProduct = {
  name: string;
  slug: string;
  category: string;
  isDemo: boolean;
  modelCode: string;
  shortDescription: string | null;
  description: string | null;
  applications: unknown;
  highlights: unknown;
  specifications: unknown;
  imageUrl: string | null;
};

const slugPattern =
  /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const modelPattern =
  /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Product images are versioned, first-party assets.
 * Example: public/product-images/robot-arm.webp
 * Stored database value: /product-images/robot-arm.webp
 *
 * External image URLs are intentionally not accepted:
 * untrusted third-party hosts create reliability,
 * licensing and privacy concerns.
 */
const localImagePattern =
  /^\/product-images\/[a-zA-Z0-9][a-zA-Z0-9._-]*\.(jpg|jpeg|png|webp|avif)$/i;

export function isValidProductImagePath(imageUrl: string): boolean {
  if (!localImagePattern.test(imageUrl)) {
    return false;
  }

  // The regex above excludes directory separators and traversal.
  try {
    const absolutePath = mediaPath(imageUrl.slice(1));
    return existsSync(absolutePath) && statSync(absolutePath).isFile();
  } catch {
    return false;
  }
}

export function getText(
  formData: FormData,
  key: string
): string {
  const value = formData.get(key);

  return typeof value === "string"
    ? value.trim()
    : "";
}

function parseLines(
  raw: string,
  maxLines: number
): string[] | null {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  if (
    lines.length > maxLines ||
    lines.some((line) => line.length > 200)
  ) {
    return null;
  }

  return lines;
}

function parseSpecifications(
  raw: string
): Specification[] | null {
  const lines = parseLines(raw, 30);

  if (!lines) {
    return null;
  }

  const result: Specification[] = [];

  for (const line of lines) {
    const separator = line.indexOf("|");

    if (separator <= 0) {
      return null;
    }

    const label = line
      .slice(0, separator)
      .trim();

    const value = line
      .slice(separator + 1)
      .trim();

    if (
      !label ||
      !value ||
      label.length > 80 ||
      value.length > 160
    ) {
      return null;
    }

    result.push({ label, value });
  }

  return result;
}

export function getProductInput(
  formData: FormData
): ProductInput | null {
  const name = getText(formData, "name");
  const modelCode = getText(formData, "modelCode");
  const slug = getText(formData, "slug");
  const category = getText(formData, "category");
  const imageUrl = getText(formData, "imageUrl");

  const shortDescription = getText(
    formData,
    "shortDescription"
  );

  const description = getText(
    formData,
    "description"
  );

  const applications = parseLines(
    getText(formData, "applications"),
    30
  );

  const highlights = parseLines(
    getText(formData, "highlights"),
    30
  );

  const specifications = parseSpecifications(
    getText(formData, "specifications")
  );

  const validCategory =
    PRODUCT_CATEGORIES.some(
      (item) => item.slug === category
    );

  const valid =
    name.length >= 2 &&
    name.length <= 150 &&
    modelCode.length >= 2 &&
    modelCode.length <= 60 &&
    modelPattern.test(modelCode) &&
    slug.length >= 2 &&
    slug.length <= 100 &&
    slugPattern.test(slug) &&
    validCategory &&
    shortDescription.length <= 500 &&
    description.length <= 6000 &&
    (imageUrl === "" || isValidProductImagePath(imageUrl)) &&
    applications !== null &&
    highlights !== null &&
    specifications !== null;

  if (
    !valid ||
    !applications ||
    !highlights ||
    !specifications
  ) {
    return null;
  }

  return {
    name,
    modelCode,
    slug,
    category,
    shortDescription:
      shortDescription || null,
    description:
      description || null,
    applications,
    highlights,
    specifications,
    imageUrl: imageUrl || null,
    featured:
      formData.get("featured") === "on",
  };
}

export function isUniqueConstraintError(
  error: unknown
): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

/**
 * Publication readiness checks.
 *
 * These checks confirm that required
 * fields exist. They do not independently
 * verify manufacturer information.
 */
export function getPublicationIssues(
  product: PublicationProduct
): string[] {
  const issues: string[] = [];
  if (product.name.trim().length < 2 || product.name.length > 150) issues.push("Enter a valid product name.");
  if (!modelPattern.test(product.modelCode) || product.modelCode.length < 2 || product.modelCode.length > 60) issues.push("Enter a valid model code.");
  if (!slugPattern.test(product.slug) || product.slug.length < 2 || product.slug.length > 100) issues.push("Enter a valid slug.");
  if (!PRODUCT_CATEGORIES.some(item => item.slug === product.category)) issues.push("Select a product category.");

  if (
    product.isDemo ||
    product.modelCode
      .toUpperCase()
      .startsWith("GR-DEMO")
  ) {
    issues.push(
      "This is a demonstration or test product."
    );
  }

  if (!product.imageUrl) {
    issues.push(
      "A primary product photo is required for publication."
    );
  } else if (!isValidProductImagePath(product.imageUrl)) {
    issues.push(
      "The photo file cannot be found under public/product-images."
    );
  }

  if (!product.shortDescription?.trim()) {
    issues.push(
      "Short description is missing."
    );
  }

  if (
    !product.description ||
    product.description.trim().length < 30
  ) {
    issues.push(
      "Full description must contain at least 30 characters."
    );
  }

  if (
    !Array.isArray(product.applications) ||
    product.applications.length === 0 || product.applications.length > 30 ||
    !product.applications.every(value => typeof value === "string" && value.trim() && value.length <= 200)
  ) {
    issues.push(
      "At least one application is required."
    );
  }

  if (
    !Array.isArray(product.highlights) ||
    product.highlights.length === 0 || product.highlights.length > 30 ||
    !product.highlights.every(value => typeof value === "string" && value.trim() && value.length <= 200)
  ) {
    issues.push(
      "At least one product highlight is required."
    );
  }

  if (
    !Array.isArray(product.specifications) ||
    product.specifications.length === 0 ||
    product.specifications.length > 30 ||
    !product.specifications.every(item => item && typeof item.label === "string" &&
      item.label.trim() && item.label.length <= 80 &&
      (typeof item.value === "string" || typeof item.value === "number") &&
      String(item.value).trim() && String(item.value).length <= 160)
  ) {
    issues.push(
      "At least one technical specification is required."
    );
  }

  return issues;
}

