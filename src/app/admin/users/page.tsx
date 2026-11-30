import type { Metadata } from "next";
import { AdminUserManagement } from "@/components/admin-user-management";
export const metadata: Metadata = { title: "Users — Nudge Admin", robots: { index: false, follow: false } };
export default function AdminUsersPage() { return <AdminUserManagement />; }
