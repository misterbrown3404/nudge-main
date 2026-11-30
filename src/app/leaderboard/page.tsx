import type { Metadata } from "next";
import { LeaderboardScreen } from "@/components/leaderboard-screen";
import "../auth.css";

export const metadata: Metadata = {
  title: "Goal leaderboards · Nudge",
  description: "See opt-in, goal-scoped progress rankings with your accountability group.",
};

export default function LeaderboardPage() {
  return <LeaderboardScreen />;
}
