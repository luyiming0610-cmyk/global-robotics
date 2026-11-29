
import type { ReactNode } from "react";

import { privateRobots } from "@/lib/site-seo";

export const metadata = { robots: privateRobots };

type Props = {
  children: ReactNode;
};

export default function AdminLayout({
  children,
}: Props) {
  return <>{children}</>;
}
