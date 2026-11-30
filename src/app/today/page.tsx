import type { Metadata } from "next";
import { AccountHome } from "@/components/account-home";
import "../auth.css";
export const metadata: Metadata = { title: "Your starting point — Nudge" };
export default function TodayPage() { return <AccountHome />; }
