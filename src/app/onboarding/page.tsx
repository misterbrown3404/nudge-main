import type { Metadata } from "next";
import { Onboarding } from "@/components/onboarding";
import "../auth.css";
export const metadata: Metadata = { title: "Your day one — Nudge", description: "Choose your goals and make Nudge feel like you." };
export default function OnboardingPage() { return <Onboarding />; }
