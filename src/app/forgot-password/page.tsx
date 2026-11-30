import type { Metadata } from "next";
import { AuthScreen } from "@/components/auth-screen";
import "../auth.css";

export const metadata: Metadata = { title: "Password recovery — Nudge", description: "Preview the password recovery flow for your Nudge account." };
export default function RecoveryPage() { return <AuthScreen mode="recovery" />; }
