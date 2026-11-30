"use client";

import { useEffect, useState, type ReactNode } from "react";
import { usePathname, useRouter } from "next/navigation";
import { LayoutDashboard, Flag, Users, Target, History } from "lucide-react";

type Admin = { id: string; name: string; email: string };
const nav = [
  { href: "/admin/", label: "Overview", icon: LayoutDashboard },
  { href: "/admin/users/", label: "Users", icon: Users },
  { href: "/admin/goals/", label: "Goals", icon: Target },
  { href: "/admin/reports/", label: "Reports", icon: Flag },
  { href: "/admin/activity/", label: "Activity log", icon: History },
];

export function AdminFrame({ children }: { children: ReactNode }) {
  const path = usePathname();
  const router = useRouter();
  const [admin, setAdmin] = useState<Admin | null>(null);
  const [access, setAccess] = useState<"loading" | "granted" | "signed_out" | "denied" | "error">("loading");
  useEffect(() => {
    if (path === "/admin/login" || path === "/admin/login/") return;
    let active = true;
    fetch("/api/admin/overview", { credentials: "same-origin", cache: "no-store" })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw Object.assign(new Error(result.error || "Unable to verify admin access."), { status: response.status });
        if (active) { setAdmin(result.admin); setAccess("granted"); }
      })
      .catch(error => { if (active) setAccess(error.status === 401 ? "signed_out" : error.status === 403 ? "denied" : "error"); });
    return () => { active = false; };
  }, [path]);

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
    router.push("/admin/login/");
  }

  if (path === "/admin/login" || path === "/admin/login/") return <div className="admin-site">{children}</div>;

  return <div className="admin-site">
    <a className="skip-link" href="#admin-content">Skip to admin content</a>
    <header className="admin-topbar"><a className="admin-top-brand" href="/admin/">nudge<span aria-hidden="true">.</span><span>ADMIN CONSOLE</span></a>
      <div className="admin-top-actions">{admin ? <div className="admin-identity"><strong>{admin.name}</strong><small>{admin.email}</small></div> : null}{access === "granted" ? <button className="admin-signout" onClick={() => void signOut()}>Sign out</button> : null}</div>
    </header>
    <div className="admin-frame">
      <nav className="admin-nav" aria-label="Admin navigation"><p>WORKSPACE</p><ul>{nav.map(item => { const Icon = item.icon; const current = item.href === "/admin/" ? path === item.href : path.startsWith(item.href); return <li key={item.href}><a href={item.href} aria-current={current ? "page" : undefined}><Icon size={18} aria-hidden="true" />{item.label}</a></li>; })}</ul></nav>
      <div className="admin-main" id="admin-content" tabIndex={-1}>
        {access === "loading" ? <p className="admin-state" role="status">Checking administrator access…</p> : access === "signed_out" ? <div className="admin-auth-prompt"><h1>Sign in to Nudge Admin</h1><p>Sign in with the account that has administrator access.</p><a href="/admin/login/">Continue to admin sign-in</a></div> : access === "denied" ? <div className="admin-auth-prompt"><h1>Administrator access required</h1><p>This account does not have permission to open the admin console.</p><a href="/admin/login/">Use another admin account</a></div> : access === "error" ? <p className="admin-state" role="alert">Could not verify administrator access. Check your connection and reload.</p> : children}
      </div>
    </div>
  </div>;
}
