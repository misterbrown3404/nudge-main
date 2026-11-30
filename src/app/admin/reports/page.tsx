import type { Metadata } from "next";
import { AdminModeration } from "@/components/admin-moderation";
export const metadata: Metadata = { title: "Reports — Nudge Admin", robots: { index: false, follow: false } };
export default function AdminReportsPage() { return <AdminModeration />; }
