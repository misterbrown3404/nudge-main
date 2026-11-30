import type { Metadata } from "next";
import { AdminLogin } from "@/components/admin-login";
export const metadata: Metadata = { title: "Administrator sign-in — Nudge", robots: { index: false, follow: false } };
export default function AdminLoginPage() { return <AdminLogin />; }
