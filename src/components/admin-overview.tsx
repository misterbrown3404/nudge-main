"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Flag, Target, Users, CheckCheck, Link2 } from "lucide-react";

type Counts = { users: number; goals: number; active_goals: number; check_ins: number; pending_reviews: number; active_shares: number; open_reports: number };
const metricItems: { key: keyof Counts; label: string }[] = [
  { key: "users", label: "Registered users" }, { key: "active_goals", label: "Active goals" },
  { key: "pending_reviews", label: "Check-ins awaiting review" }, { key: "open_reports", label: "Open public reports" },
];

export function AdminOverview() {
  const [counts, setCounts] = useState<Counts | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/admin/overview", { credentials: "same-origin", cache: "no-store" }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn’t load overview.");
      setCounts(result.counts);
    }).catch(reason => setError(reason instanceof Error ? reason.message : "Couldn’t load overview."));
  }, []);

  return <main>
    <div className="admin-heading"><div><p className="admin-kicker">NUDGE OPERATIONS</p><h1>Website overview</h1><p>A current snapshot of participation and items that may need attention.</p></div></div>
    {error ? <p className="admin-state" role="alert">{error}</p> : null}
    <section aria-label="Website activity" className="admin-metric-grid">
      {metricItems.map(metric => <article className="admin-metric" key={metric.key}><span>{metric.label}</span><strong>{counts ? Number(counts[metric.key]).toLocaleString() : "—"}</strong></article>)}
    </section>
    <div className="admin-shortcuts">
      <article className="admin-shortcut"><Users size={20} aria-hidden="true" /><strong>{counts ? Number(counts.users).toLocaleString() : "Accounts"}</strong><p>Review account email, verification status, join date, and goal participation.</p><a href="/admin/users/">Open users <ArrowRight size={16} /></a></article>
      <article className="admin-shortcut"><Target size={20} aria-hidden="true" /><strong>{counts ? Number(counts.goals).toLocaleString() : "Goals"}</strong><p>See goal owners, categories, current status, members, and check-in counts.</p><a href="/admin/goals/">Open goals <ArrowRight size={16} /></a></article>
      <article className="admin-shortcut"><Flag size={20} aria-hidden="true" /><strong>{counts ? Number(counts.open_reports).toLocaleString() : "Reports"} open reports</strong><p>Review public milestone reports and record a moderation outcome.</p><a href="/admin/reports/">Review reports <ArrowRight size={16} /></a></article>
    </div>
    <section className="admin-shortcuts" aria-label="Additional website totals">
      <article className="admin-shortcut"><CheckCheck size={20} aria-hidden="true" /><strong>{counts ? Number(counts.check_ins).toLocaleString() : "—"} check-ins</strong><p>Total submitted check-ins across goals.</p></article>
      <article className="admin-shortcut"><Link2 size={20} aria-hidden="true" /><strong>{counts ? Number(counts.active_shares).toLocaleString() : "—"} public shares</strong><p>Share links that have not been revoked.</p></article>
    </section>
    <p className="admin-security-note">Account passwords and private evidence are not displayed here. Admin access is granted to an existing account by an authorized operator.</p>
  </main>;
}
