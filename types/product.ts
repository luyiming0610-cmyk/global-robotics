
/**
 * Global Robotics
 * Product Data Architecture
 *
 * Designed for:
 * - Product Catalog
 * - AI Product Recommendation
 * - RFQ (Request for Quotation)
 * - CRM Integration
 */

// ============================================
// 1. Product Categories
// ============================================

export const PRODUCT_CATEGORIES = [
  {
    slug: "robotic-arms",
    label: "Industrial Robot Arms",
    description: "Precision robotic arms for industrial automation.",
  },
  {
    slug: "collaborative-robots",
    label: "Collaborative Robots",
    description: "Flexible robotic systems designed for human collaboration.",
  },
  {
    slug: "mobile-robots",
    label: "Autonomous Mobile Robots",
    description: "Intelligent mobile platforms for material handling.",
  },
  {
    slug: "machine-vision",
    label: "Machine Vision",
    description: "Vision systems for inspection and automation.",
  },
  {
    slug: "automation-cells",
    label: "Automation Systems",
    description: "Integrated solutions for industrial production.",
  },
] as const;

export type ProductCategorySlug =
  (typeof PRODUCT_CATEGORIES)[number]["slug"];


// ============================================
// 2. Product Visual Types
// ============================================

export type ProductVisual =
  | "robot-arm"
  | "collaborative-robot"
  | "mobile-robot"
  | "machine-vision"
  | "automation-cell";


// ============================================
// 3. Product Data Verification
// ============================================

export type ProductDataStatus =
  | "verified"
  | "illustrative"
  | "unknown";


// ============================================
// 4. Technical Attribute Groups
// ============================================

export type TechnicalAttributeGroup =
  | "performance"
  | "mechanical"
  | "electrical"
  | "vision"
  | "navigation"
  | "safety"
  | "environmental"
  | "integration"
  | "other";


// ============================================
// 5. Technical Attribute Values
// ============================================

export type TechnicalAttributeValue =
  | string
  | number
  | boolean
  | null;


// ============================================
// 6. Technical Comparison Rules
// ============================================

export type TechnicalComparison =
  | "higher-is-better"
  | "lower-is-better"
  | "exact"
  | "informational";


// ============================================
// 7. Product Data Sources
// ============================================

export interface ProductDataSource {
  type:
    | "manufacturer-datasheet"
    | "manufacturer-website"
    | "internal-document"
    | "demo";

  name?: string;

  url?: string;

  documentVersion?: string;

  verifiedAt?: string;
}


// ============================================
// 8. Generic Technical Attributes
// ============================================

export interface ProductTechnicalAttribute {
  /**
   * Unique technical parameter identifier.
   * Example: payload, reach, repeatability.
   */
  key: string;

  /**
   * Human-readable parameter name.
   */
  label: string;

  /**
   * Actual parameter value.
   */
  value: TechnicalAttributeValue;

  /**
   * Measurement unit.
   * Example: kg, mm, MPa, V, W.
   */
  unit?: string;

  /**
   * Technical parameter category.
   */
  group: TechnicalAttributeGroup;

  /**
   * Product configurations or scenarios
   * where this parameter applies.
   */
  appliesTo?: string[];

  /**
   * Comparison strategy for AI matching.
   */
  comparison?: TechnicalComparison;

  /**
   * Reliability status of this parameter.
   */
  status: ProductDataStatus;

  /**
   * Source of the technical information.
   */
  source?: ProductDataSource;
}


// ============================================
// 9. Product Display Specifications
// ============================================

export interface ProductSpecification {
  label: string;

  value: string;
}


// ============================================
// 10. Main Product Interface
// ============================================

export interface Product {
  // Basic identification
  id: string;

  slug: string;

  name: string;

  model: string;

  category: ProductCategorySlug;


  // Product descriptions
  shortDescription: string;

  description: string;


  // Product applications and features
  applications: string[];

  highlights: string[];


  // Specifications displayed on product pages
  specifications: ProductSpecification[];


  // Structured technical data for AI matching
  technicalAttributes?: ProductTechnicalAttribute[];


  // Overall product data reliability
  dataStatus?: ProductDataStatus;


  // Website display configuration
  featured: boolean;

  visual: ProductVisual;
}
