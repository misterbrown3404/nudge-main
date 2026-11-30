import type { Metadata } from "next";
import { ProfileSettings } from "@/components/profile-settings";
import "../auth.css";

export const metadata: Metadata = { title: "Your profile · Nudge", description: "Edit your Nudge display name, profile photo, and personal settings." };

export default function ProfilePage() { return <ProfileSettings />; }
