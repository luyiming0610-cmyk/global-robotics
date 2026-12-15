import { privateRobots } from "@/lib/site-seo";

export const metadata = { title: "Customer Quotation", robots: privateRobots };
export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
