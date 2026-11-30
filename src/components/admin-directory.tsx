"use client";

import { useEffect, useState } from "react";

type UserRow = { id: string; name: string; email: string; email_verified: number; created_at: string; goal_memberships: number; is_admin: number };
type GoalRow = { id: string; title: string; category: string; status: string; created_at: string; owner_name: string; owner_email: string; members: number; check_ins: number };
type DirectoryResponse = { users?: UserRow[]; goals?: GoalRow[] };

function dateLabel(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "Date unavailable" : parsed.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function AdminDirectory({ kind }: { kind: "users" | "goals" }) {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<UserRow[] | GoalRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const abort = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true); setError("");
      fetch(`/api/admin/${kind}?q=${encodeURIComponent(query)}`, { credentials: "same-origin", cache: "no-store", signal: abort.signal })
        .then(async response => { const result = await response.json(); if (!response.ok) throw new Error(result.error || "Couldn’t load records."); if (active) setRows(kind === "users" ? result.users : result.goals); })
        .catch(reason => { if (active && reason.name !== "AbortError") setError(reason instanceof Error ? reason.message : "Couldn’t load records."); })
        .finally(() => { if (active) setLoading(false); });
    }, 160);
    return () => { active = false; window.clearTimeout(timer); abort.abort(); };
  }, [kind, query]);

  const users = kind === "users" ? rows as UserRow[] : [];
  const goals = kind === "goals" ? rows as GoalRow[] : [];
  return <main>
    <div className="admin-heading"><div><p className="admin-kicker">DIRECTORY</p><h1>{kind === "users" ? "User accounts" : "Goals"}</h1><p>{kind === "users" ? "Find accounts and see their basic access and participation details." : "Review goal ownership and high-level activity."}</p></div></div>
    <div className="admin-directory-tools"><label><span className="skip-link">Search {kind}</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={kind === "users" ? "Search by name or email" : "Search by goal, owner, or email"} aria-label={kind === "users" ? "Search users by name or email" : "Search goals by title or owner"} /></label><p className="admin-results-caption">Showing up to 100 newest records</p></div>
    {loading ? <p className="admin-state" role="status">Loading {kind}…</p> : error ? <p className="admin-state" role="alert">{error}</p> : rows.length === 0 ? <p className="admin-state">No matching {kind} found.</p> : <div className="admin-table-wrap"><table className="admin-table"><thead>{kind === "users" ? <tr><th>Name</th><th>Account</th><th>Joined</th><th>Goals</th><th>Access</th></tr> : <tr><th>Goal</th><th>Owner</th><th>Created</th><th>Members</th><th>Check-ins</th></tr>}</thead><tbody>{kind === "users" ? users.map(user => <tr key={user.id}><td data-label="Name"><strong>{user.name}</strong></td><td data-label="Account"><strong>{user.email}</strong><small>{user.email_verified ? "Email verified" : "Email not verified"}</small></td><td data-label="Joined">{dateLabel(user.created_at)}</td><td data-label="Goals">{Number(user.goal_memberships).toLocaleString()}</td><td data-label="Access"><span className="admin-status">{user.is_admin ? "Administrator" : "Member"}</span></td></tr>) : goals.map(goal => <tr key={goal.id}><td data-label="Goal"><strong>{goal.title}</strong><small>{goal.category} · <span className={`admin-status is-${goal.status}`}>{goal.status}</span></small></td><td data-label="Owner"><strong>{goal.owner_name}</strong><small>{goal.owner_email}</small></td><td data-label="Created">{dateLabel(goal.created_at)}</td><td data-label="Members">{Number(goal.members).toLocaleString()}</td><td data-label="Check-ins">{Number(goal.check_ins).toLocaleString()}</td></tr>)}</tbody></table></div>}
  </main>;
}
