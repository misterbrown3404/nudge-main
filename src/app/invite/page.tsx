import type { Metadata } from "next";
import { InviteReviewer } from "@/components/invite-reviewer";
import "../auth.css";

export const metadata: Metadata = { title: "Friend invitation — Nudge" };

export default function InvitePage() {
  return <InviteReviewer />;
}
