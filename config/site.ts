
/**
 * Global Robotics
 * Central website configuration
 *
 * English-first B2B industrial automation website.
 * Actual suppliers and published products must be verified.
 */

export const siteConfig = {
  projectName: "Global Robotics",

  brandName: "Global Robotics",

  description:
    "Industrial robotics, equipment specifications and automation project enquiries.",

  defaultLocale: "en",

  supportedLocales: ["en", "zh-CN"],

  navigation: [
    {
      label: "Home",
      href: "/",
    },
    {
      label: "Products",
      href: "/products",
    },
    {
      label: "Concepts", 
      href: "/showcase" 
      },
    {
      label: "Solutions",
      href: "/solutions",
    },
    {
      label: "Industries",
      href: "/industries",
    },
    { label: "Resources", href: "/resources" },
    {
      label: "About",
      href: "/about",
    },
    {
      label: "Contact",
      href: "/contact",
    },
  ],

  primaryCta: {
    label: "Request a Quote",
    href: "/rfq",
  },

  footer: {
    description:
      "Product availability and specifications are subject to supplier confirmation.",

    copyright: "Global Robotics",

    productLinks: [
      {
        label: "Industrial Robot Arms",
        href: "/products?category=robotic-arms",
      },
      {
        label: "Collaborative Robots",
        href: "/products?category=collaborative-robots",
      },
      {
        label: "Autonomous Mobile Robots",
        href: "/products?category=mobile-robots",
      },
      {
        label: "Machine Vision",
        href: "/products?category=machine-vision",
      },
      {
        label: "Automation Systems",
        href: "/products?category=automation-cells",
      },
    ],

    companyLinks: [
      { label: "Privacy", href: "/privacy" },
      {
        label: "About Us",
        href: "/about",
      },
      {
        label: "Solutions",
        href: "/solutions",
      },
      {
        label: "Industries",
        href: "/industries",
      },
      {
        label: "Contact",
        href: "/contact",
      },
      {
        label: "Request a Quote",
        href: "/rfq",
      },
    ],
  },
} as const;
