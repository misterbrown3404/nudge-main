import type { Metadata } from "next";
import { AdminOverview } from "@/components/admin-overview";

export const metadata: Metadata = { title: "Overview — Nudge Admin", robots: { index: false, follow: false } };
export default function AdminPage() { return <AdminOverview />; }
