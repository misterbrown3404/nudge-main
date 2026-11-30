import type { Metadata } from "next";
import { AdminDirectory } from "@/components/admin-directory";
export const metadata: Metadata = { title: "Goals — Nudge Admin", robots: { index: false, follow: false } };
export default function AdminGoalsPage() { return <AdminDirectory kind="goals" />; }
