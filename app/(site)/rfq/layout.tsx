import { privateRobots } from "@/lib/site-seo";

export const metadata = { title: "Request a Quote", robots: privateRobots };
export default function Layout({ children }: { children: React.ReactNode }) {
  return children;
}
