import type { Metadata } from "next";
import { AuthScreen } from "@/components/auth-screen";
import "../auth.css";

export const metadata: Metadata = { title: "Sign up — Nudge", description: "Give your coding, gym, and learning goals a day one. Preview Nudge account setup." };
export default function SignupPage() { return <AuthScreen mode="signup" />; }
