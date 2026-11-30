import type { ReactNode } from "react";
import type { Metadata } from "next";
import { AdminFrame } from "@/components/admin-frame";
import "./admin.css";

export const metadata: Metadata = { manifest: null, robots: { index: false, follow: false } };

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <AdminFrame>{children}</AdminFrame>;
}
