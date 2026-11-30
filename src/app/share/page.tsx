import type { Metadata } from "next";
import { PublicMilestone } from "@/components/public-milestone";
import "../auth.css";

export const metadata: Metadata = { title: "A Nudge milestone", robots: { index: false, follow: false } };
export default function SharePage() { return <PublicMilestone />; }
