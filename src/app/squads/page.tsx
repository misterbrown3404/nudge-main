import type { Metadata } from "next";
import { SquadsScreen } from "@/components/squads-screen";
import "../auth.css";

export const metadata: Metadata = {
  title: "Your squads · Nudge",
  description: "See shared goals and the confirmed progress each member chooses to share within the goal.",
};

export default function SquadsPage() {
  return <SquadsScreen />;
}
