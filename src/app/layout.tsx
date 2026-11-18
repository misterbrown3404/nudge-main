import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import "./globals.css";

const manrope = localFont({ src: "../../node_modules/@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2", variable: "--font-body-family", display: "swap", weight: "200 800" });
const spaceGrotesk = localFont({ src: "../../node_modules/@fontsource-variable/space-grotesk/files/space-grotesk-latin-wght-normal.woff2", variable: "--font-display-family", display: "swap", weight: "300 700" });

export const metadata: Metadata = {
  title: "Nudge — Less someday. More day one.",
  description: "Turn your coding, gym, and learning goals into everyday progress. Make a plan, check in with proof, and follow through with your people.",
  openGraph: {
    title: "Less someday. More day one.",
    description: "Your goals. A real plan. Your people in your corner. Meet Nudge.",
    type: "website",
    siteName: "Nudge",
  },
  twitter: { card: "summary", title: "Nudge — Less someday. More day one." },
  robots: { index: false, follow: false },
  icons: { icon: "/favicon.svg" },
};

export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f8f9f5" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body className={`${manrope.variable} ${spaceGrotesk.variable}`}>{children}</body></html>;
}

