"use client";

import { useCallback, useEffect, useState } from "react";

type Report = { id: string; reason: string; status: "open" | "resolved" | "dismissed"; action: "none" | "share_revoked"; created_at: string; moderator_note: string; milestone_title: string; goal_title: string };

export function AdminModeration() {
  const [reports, setReports] = useState<Report[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const loadReports = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/admin/reports/", { credentials: "same-origin", cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn’t load reports.");
      setReports(result.reports);
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Couldn’t load reports."); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void loadReports(); }, [loadReports]);

  async function resolve(reportId: string, status: "resolved" | "dismissed", action: "none" | "share_revoked") {
    setError("");
    try {
      const response = await fetch(`/api/admin/reports/${reportId}/resolve/`, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status, action, note: "" }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn’t update this report.");
      await loadReports();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Couldn’t update this report."); }
  }

  return <main>
    <div className="admin-heading"><div><p className="admin-kicker">PUBLIC SHARING</p><h1>Reported milestones</h1><p>Review reports about public milestone pages. Revoking a share link makes its page unavailable.</p></div><button className="admin-signout" onClick={() => void loadReports()}>Refresh reports</button></div>
      {error ? <p role="alert" className="admin-state">{error}{error.includes("sign in") ? <> <a href="/login/?next=%2Fadmin%2F">Sign in</a></> : null}</p> : null}
      {loading ? <p role="status" className="admin-state">Loading reports…</p> : reports.length ? <ul className="admin-report-list">{reports.map(report => <li key={report.id}><div className="admin-report-heading"><div><strong>{report.milestone_title}</strong><small>Goal: {report.goal_title}</small></div><span className={`admin-status is-${report.status}`}>{report.status}</span></div><p>{report.reason}</p><small>Reported {new Date(report.created_at).toLocaleString()}</small>{report.status === "open" ? <div className="admin-report-actions"><button className="button button-dark" onClick={() => void resolve(report.id, "resolved", "share_revoked")}>Revoke link and resolve</button><button className="admin-signout" onClick={() => void resolve(report.id, "dismissed", "none")}>Dismiss report</button></div> : <p className="admin-report-action-note">Action: {report.action === "share_revoked" ? "share link revoked" : "no change"}</p>}</li>)}</ul> : <p className="admin-state">No reports to review.</p>}
  </main>;
}
