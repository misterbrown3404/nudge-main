import type { Metadata } from "next";
import { AccountHome } from "@/components/account-home";
import "../auth.css";

export const metadata: Metadata = { title: "Dashboard — Nudge" };

export default function DashboardPage() {
  return <AccountHome />;
}
