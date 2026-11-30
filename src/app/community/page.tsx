import type { Metadata } from "next";
import { CommunityFeed } from "@/components/community-feed";
import "../auth.css";
import "./community.css";

export const metadata: Metadata = {
  title: "Community progress · Nudge",
  description: "See milestones people chose to share after a goal reviewer confirmed them.",
};

export default function CommunityPage() {
  return <CommunityFeed />;
}
