"use client";

import { useEffect, useState } from "react";

type AuditEvent = {
  id: string;
  actor_type: "admin" | "bootstrap_operator" | "unknown";
  actor_name: string | null;
  actor_email: string | null;
  event_type: string;
  target_type: string;
  target_id: string;
  summary: string;
  metadata: Record<string, unknown> | string | null;
  created_at: string;
};

function readableType(value: string) {
  return value.split("_").map(part => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

export function AdminAuditLog() {
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/admin/audit", { credentials: "same-origin", cache: "no-store" })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Couldn’t load the activity log.");
        setEvents(result.events);
      })
      .catch(reason => setError(reason instanceof Error ? reason.message : "Couldn’t load the activity log."))
      .finally(() => setLoading(false));
  }, []);

  return <main>
    <div className="admin-heading"><div><p className="admin-kicker">ADMIN OPERATIONS</p><h1>Activity log</h1><p>Recent role grants, account access changes, and public-share moderation decisions.</p></div></div>
    <p className="admin-security-note">This is an application-level append-only history. The console provides no edit or delete controls.</p>
    {loading ? <p className="admin-state" role="status">Loading admin activity…</p> : error ? <p className="admin-state" role="alert">{error}</p> : events.length === 0 ? <p className="admin-state">No admin activity has been recorded yet.</p> : <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Record</th></tr></thead><tbody>{events.map(event => {
      const date = new Date(event.created_at);
      const actor = event.actor_name || (event.actor_type === "bootstrap_operator" ? "Bootstrap operator" : event.actor_type === "unknown" ? "Unknown (historical event)" : "Former admin account");
      let metadata: Record<string, unknown> = {};
      try { metadata = typeof event.metadata === "string" ? JSON.parse(event.metadata) : event.metadata || {}; } catch { metadata = {}; }
      const reason = typeof metadata.reason === "string" ? metadata.reason : "";
      const action = event.event_type === "account_suspended" ? "Account suspended" : event.event_type === "account_restored" ? "Account restored" : readableType(event.event_type);
      return <tr key={event.id}><td data-label="When">{Number.isNaN(date.getTime()) ? "Date unavailable" : <time dateTime={date.toISOString()}>{date.toLocaleString()}</time>}</td><td data-label="Actor"><strong>{actor}</strong>{event.actor_email ? <small>{event.actor_email}</small> : <small>Command-line grant</small>}</td><td data-label="Action"><strong>{action}</strong><small>{event.summary}</small>{reason && <small className="admin-audit-reason">Reason: {reason}</small>}</td><td data-label="Record"><strong>{readableType(event.target_type)}</strong><small>{event.target_id}</small></td></tr>;
    })}</tbody></table></div>}
  </main>;
}
