"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { Home, Rss, ShieldCheck, Trophy, Users, UserRound, Download } from "lucide-react";
import type { AccountUser } from "@/lib/account";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
};

const primaryNavigation = [
  { label: "Today", href: "/dashboard/", icon: Home, available: true },
  { label: "Squads", href: "/squads/", icon: Users, available: true },
  { label: "Feed", href: "/community/", icon: Rss, available: true },
  { label: "Profile", href: "/profile/", icon: UserRound, available: true },
] as const;

function isCurrentPage(label: string, pathname: string) {
  if (label === "Today") return ["/today", "/today/", "/dashboard/", "/dashboard"].includes(pathname);
  if (label === "Squads") return pathname === "/squads" || pathname.startsWith("/squads/");
  if (label === "Feed") return pathname === "/community" || pathname.startsWith("/community/");
  if (label === "Leaderboard") return pathname === "/leaderboard" || pathname.startsWith("/leaderboard/");
  if (label === "Profile") return pathname === "/profile" || pathname.startsWith("/profile/") || pathname === "/settings/visibility" || pathname.startsWith("/settings/visibility/");
  return false;
}

function NavigationItems({ pathname }: { pathname: string }) {
  return <ul className="app-nav-list">{primaryNavigation.map(({ label, href, icon: Icon, available }) => (
    <li key={label}>
      {available
        ? <a className={`app-nav-link${isCurrentPage(label, pathname) ? " is-current" : ""}`} href={href} aria-current={isCurrentPage(label, pathname) ? "page" : undefined}><Icon size={20} /><span>{label}</span></a>
        : <button className="app-nav-link is-unavailable" type="button" disabled aria-label={`${label}, coming soon`} title="Available in a later release"><Icon size={20} /><span>{label}</span><small>Soon</small></button>}
    </li>
  ))}</ul>;
}

export function AppShell({ user, onLogout, children }: { user: AccountUser; onLogout: () => void; children: React.ReactNode }) {
  const pathname = usePathname() || "/dashboard/";
  const [online, setOnline] = useState(true);
  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [installMessage, setInstallMessage] = useState("");

  useEffect(() => {
    setOnline(navigator.onLine);
    const handleOnline = () => setOnline(true);
    const handleOffline = () => setOnline(false);
    const handleInstallAvailable = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    const handleInstalled = () => {
      setInstallPrompt(null);
      setInstallMessage("Nudge is installed on this device.");
    };
    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("beforeinstallprompt", handleInstallAvailable);
    window.addEventListener("appinstalled", handleInstalled);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("beforeinstallprompt", handleInstallAvailable);
      window.removeEventListener("appinstalled", handleInstalled);
    };
  }, []);

  async function installApp() {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === "accepted") setInstallMessage("Nudge is being installed on this device.");
    setInstallPrompt(null);
  }

  return <div className="nudge-app-shell">
    <a className="skip-link" href="#app-main">Skip to main content</a>
    <aside className="app-sidebar" aria-label="Nudge app navigation">
      <a className="wordmark app-wordmark" href="/dashboard/" aria-label="Nudge Today"><span className="brand-symbol" aria-hidden="true"><i /><i /><i /></span>nudge<span className="brand-period">.</span></a>
      <p className="app-sidebar-label">YOUR SPACE</p>
      <nav aria-label="Main navigation"><NavigationItems pathname={pathname} /></nav>
      <p className="app-sidebar-label app-more-label">MORE</p>
      <ul className="app-nav-list"><li><a className={`app-nav-link${isCurrentPage("Leaderboard", pathname) ? " is-current" : ""}`} href="/leaderboard/" aria-current={isCurrentPage("Leaderboard", pathname) ? "page" : undefined}><Trophy size={20} /><span>Leaderboard</span></a></li></ul>
      <div className="app-sidebar-bottom">
        <p><ShieldCheck size={17} />Your goals start private.</p>
        <span>Check-ins are only progress after they’re received and reviewed.</span>
      </div>
    </aside>
    <div className="app-main-column">
      <header className="app-topbar">
        <div className="app-topbar-title"><span>NUDGE</span><strong>Today</strong></div>
        <div className="app-topbar-actions">
          {!online ? <span className="app-connection app-connection-offline" role="status">Offline · submissions need a connection</span> : <span className="app-connection"><span aria-hidden="true" /> Connected</span>}
          {installPrompt ? <button className="app-install-button" type="button" onClick={() => void installApp()}><Download size={17} />Install app</button> : null}
          <a className="app-user-chip" href="/profile/" title="Edit profile">{user.hasAvatar ? <img src="/api/profile/avatar/" alt="" /> : <span aria-hidden="true">{user.name.trim().charAt(0).toUpperCase() || "N"}</span>}<strong>{user.name}</strong></a>
          <button className="app-logout" type="button" onClick={onLogout}>Log out</button>
        </div>
      </header>
      {installMessage ? <p className="app-install-message" role="status">{installMessage}</p> : null}
      {!online ? <div className="app-offline-banner" role="status"><strong>You’re offline.</strong><span>Saved screens may open, but check-ins need a server connection. Nothing is submitted automatically.</span></div> : null}
      <main className="app-content" id="app-main">{children}</main>
      <nav className="app-mobile-nav" aria-label="Main navigation"><NavigationItems pathname={pathname} /></nav>
    </div>
  </div>;
}
