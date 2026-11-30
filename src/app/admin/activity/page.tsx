import type { Metadata } from "next";
import { AdminAuditLog } from "@/components/admin-audit-log";
export const metadata: Metadata = { title: "Activity log — Nudge Admin", robots: { index: false, follow: false } };
export default function AdminActivityPage() { return <AdminAuditLog />; }
