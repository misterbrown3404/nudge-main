import type { Metadata } from "next";
import { VisibilitySettings } from "@/components/visibility-settings";
import "../../auth.css";
import "./visibility.css";

export const metadata: Metadata = {
  title: "Sharing and visibility · Nudge",
  description: "Manage your public milestone links and hidden Community members.",
};

export default function VisibilityPage() {
  return <VisibilitySettings />;
}
