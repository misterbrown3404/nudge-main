import type { Metadata } from "next";
import { IntegrationsHub } from "@/components/integrations-hub";
import "./integrations.css";

export const metadata: Metadata = {
  title: "Your tools. Your kind of proof. — Nudge integrations",
  description: "Explore Nudge’s coding, gym, and learning integrations. Preview Todoist configuration, choose your evidence, and understand each connection.",
};

export default function IntegrationsPage() {
  return <IntegrationsHub />;
}
