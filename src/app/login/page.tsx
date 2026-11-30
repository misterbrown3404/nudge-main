import type { Metadata } from "next";
import { AuthScreen } from "@/components/auth-screen";
import "../auth.css";

export const metadata: Metadata = { title: "Log in — Nudge", description: "Return for your next small step. Preview Nudge login." };
export default function LoginPage() { return <AuthScreen mode="login" />; }
