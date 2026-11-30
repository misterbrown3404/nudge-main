"use client";

import { useEffect, useState } from "react";

type UserRow = { id: string; name: string; email: string; email_verified: number; created_at: string; goal_memberships: number; is_admin: number; is_self: number; account_status: "active" | "suspended" };
function dateLabel(value: string) {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? "Date unavailable" : parsed.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export function AdminUserManagement() {
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<UserRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState("");
  const [confirming, setConfirming] = useState("");
  const [reasons, setReasons] = useState<Record<string, string>>({});

  async function loadUsers(signal?: AbortSignal) {
    setLoading(true); setError("");
    try {
      const response = await fetch(`/api/admin/users?q=${encodeURIComponent(query)}`, { credentials: "same-origin", cache: "no-store", signal });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn’t load accounts.");
      setRows(result.users);
    } catch (reason) {
      if (reason instanceof Error && reason.name !== "AbortError") setError(reason.message || "Couldn’t load accounts.");
    } finally { if (!signal?.aborted) setLoading(false); }
  }

  useEffect(() => {
    const abort = new AbortController();
    const timer = window.setTimeout(() => { void loadUsers(abort.signal); }, 160);
    return () => { window.clearTimeout(timer); abort.abort(); };
  }, [query]);

  async function changeStatus(user: UserRow) {
    const suspended = user.account_status === "suspended";
    const reason = (reasons[user.id] || "").trim();
    if (reason.length < 10 || reason.length > 500) { setError("Enter a reason in 10–500 characters before continuing."); return; }
    if (confirming !== user.id) { setConfirming(user.id); setError(""); return; }
    setWorking(user.id); setError(""); setNotice("");
    try {
      const response = await fetch(`/api/admin/users/${user.id}/${suspended ? "restore" : "suspend"}`, {
        method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn’t update this account.");
      setNotice(`${user.name}’s account is now ${result.account_status}.`);
      setConfirming("");
      setReasons(current => ({ ...current, [user.id]: "" }));
      await loadUsers();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Couldn’t update this account."); }
    finally { setWorking(""); }
  }

  return <main>
    <div className="admin-heading"><div><p className="admin-kicker">DIRECTORY</p><h1>User accounts</h1><p>Review account access and participation. Suspension blocks sign-in and revokes active sessions; goal and check-in records stay intact.</p></div></div>
    <div className="admin-directory-tools"><label><span className="skip-link">Search users</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search by name or email" aria-label="Search users by name or email" /></label><p className="admin-results-caption">Showing up to 100 newest records</p></div>
    {notice && <p className="admin-success" role="status">{notice}</p>}
    {error && <p className="admin-state" role="alert">{error}</p>}
    {loading ? <p className="admin-state" role="status">Loading accounts…</p> : error && !rows.length ? null : rows.length === 0 ? <p className="admin-state">No matching accounts found.</p> : <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Name</th><th>Account</th><th>Joined</th><th>Goals</th><th>Access</th><th>Account action</th></tr></thead><tbody>{rows.map(user => {
      const protectedAccount = Boolean(user.is_admin || user.is_self);
      const suspended = user.account_status === "suspended";
      return <tr key={user.id}>
        <td data-label="Name"><strong>{user.name}</strong></td>
        <td data-label="Account"><strong>{user.email}</strong><small>{user.email_verified ? "Email verified" : "Email not verified"}</small></td>
        <td data-label="Joined">{dateLabel(user.created_at)}</td>
        <td data-label="Goals">{Number(user.goal_memberships).toLocaleString()}</td>
        <td data-label="Access"><span className={`admin-status is-${user.account_status}`}>{suspended ? "Suspended" : user.is_admin ? "Administrator" : "Member"}</span></td>
        <td data-label="Account action">{protectedAccount ? <small>{user.is_self ? "Your account is protected" : "Administrator account protected"}</small> : <div className="admin-account-action">
          <label><span className="skip-link">Reason for {suspended ? "restoring" : "suspending"} {user.name}’s account</span><textarea value={reasons[user.id] || ""} maxLength={500} rows={2} onChange={event => setReasons(current => ({ ...current, [user.id]: event.target.value }))} placeholder="Reason (10–500 characters)" aria-label={`Reason for ${suspended ? "restoring" : "suspending"} ${user.name}’s account`} /></label>
          {confirming === user.id && <div className="admin-confirm-action"><p>{suspended ? "Restore access? This will allow a new sign-in." : "Suspend access now? Active sessions will end. Goals and check-ins stay unchanged."}</p><button type="button" className="admin-button" disabled={working === user.id} onClick={() => void changeStatus(user)}>{working === user.id ? "Saving…" : suspended ? "Confirm restoration" : "Confirm suspension"}</button><button type="button" className="admin-text-button" disabled={working === user.id} onClick={() => setConfirming("")}>Cancel</button></div>}
          {confirming !== user.id && <button type="button" className={suspended ? "admin-button" : "admin-button is-danger"} disabled={working === user.id || (reasons[user.id] || "").trim().length < 10} onClick={() => void changeStatus(user)}>{suspended ? "Restore account" : "Suspend account"}</button>}
        </div>}</td>
      </tr>;
    })}</tbody></table></div>}
  </main>;
}
