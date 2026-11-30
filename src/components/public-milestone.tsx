"use client";

import { useEffect, useRef, useState } from "react";

type PublicMilestoneData = { milestone_title: string; goal_title: string };

export function PublicMilestone() {
  const [milestone, setMilestone] = useState<PublicMilestoneData | null>(null);
  const [error, setError] = useState("");
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [reportStatus, setReportStatus] = useState("");
  const [sharerId, setSharerId] = useState<string | null>(null);
  const [isSignedIn, setIsSignedIn] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [blockConfirm, setBlockConfirm] = useState(false);
  const [blockStatus, setBlockStatus] = useState("");
  const blockConfirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => { if (blockConfirm) blockConfirmRef.current?.focus(); }, [blockConfirm]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const reference = params.get("token") || params.get("shareId");
    if (!reference) { setError("This shared milestone is unavailable."); return; }
    let active = true;
    fetch("/api/auth/me", { cache: "no-store" })
      .then(response => { if (active) setIsSignedIn(response.ok); })
      .then(() => fetch(`/api/public/milestones/${encodeURIComponent(reference)}`, { cache: "no-store" }))
      .then(async response => {
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "This shared milestone is unavailable.");
        return data as { milestone: PublicMilestoneData; sharerId?: string | null; blocked?: boolean };
      })
      .then(value => { if (active) { setMilestone(value.milestone); setSharerId(value.sharerId || null); setBlocked(Boolean(value.blocked)); } })
      .catch(failure => { if (active) setError(failure instanceof Error ? failure.message : "This shared milestone is unavailable."); });
    return () => { active = false; };
  }, []);

  async function toggleBlock() {
    if (!sharerId) return;
    setBlockStatus("");
    try {
      const response = await fetch(`/api/users/blocks/${encodeURIComponent(sharerId)}`, { method: blocked ? "DELETE" : "POST", headers: { "Content-Type": "application/json" } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn’t update your block settings.");
      setBlocked(!blocked); setBlockConfirm(false);
      setBlockStatus(blocked ? "You’ll see milestones shared by this member again." : "Milestones shared by this member are now hidden for you.");
    } catch (failure) { setBlockStatus(failure instanceof Error ? failure.message : "Couldn’t update your block settings."); }
  }

  async function submitReport(event: React.FormEvent) {
    event.preventDefault();
    const params = new URLSearchParams(window.location.search);
    const reference = params.get("token") || params.get("shareId");
    if (!reference) return;
    setReportStatus("");
    try {
      const response = await fetch(`/api/public/milestones/${encodeURIComponent(reference)}/report`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: reportReason }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Couldn’t send the report.");
      setReportStatus("Thanks. The Nudge team will review this page."); setReportOpen(false); setReportReason("");
    } catch (failure) { setReportStatus(failure instanceof Error ? failure.message : "Couldn’t send the report."); }
  }

  return <main className="public-milestone-page">
    <a className="public-milestone-wordmark" href="/">nudge<span>.</span></a>
    {milestone ? <article className="public-milestone-card" aria-labelledby="public-milestone-title">
      <p className="auth-kicker">MILESTONE COMPLETE</p>
      <h1 id="public-milestone-title">{milestone.milestone_title}</h1>
      <p className="public-milestone-goal">Part of <strong>{milestone.goal_title}</strong></p>
      <p className="public-milestone-confirmation">Confirmed by a goal reviewer</p>
      <a className="button button-dark" href="/">Make a start with Nudge</a>
      {sharerId ? <section className="public-milestone-block" aria-label="Member visibility controls">
        {blocked ? <><p>You’ve hidden milestones shared by this member.</p><button type="button" onClick={toggleBlock}>Undo hide</button></> : blockConfirm ? <><p>Hide milestones shared by this member from your signed-in Nudge experience? They won’t be notified.</p><button ref={blockConfirmRef} type="button" onClick={toggleBlock}>Hide member</button><button type="button" onClick={() => setBlockConfirm(false)}>Cancel</button></> : <button type="button" onClick={() => setBlockConfirm(true)}>Hide milestones shared by this member</button>}
        {blockStatus ? <p role="status">{blockStatus}</p> : null}
      </section> : !isSignedIn ? <p className="public-milestone-block-hint"><a href="/login/">Sign in</a> to manage which members you see.</p> : null}
      {reportOpen ? <form className="public-milestone-report" onSubmit={submitReport}><label htmlFor="report-reason">What should we review?</label><textarea id="report-reason" value={reportReason} minLength={10} maxLength={500} onChange={event => setReportReason(event.target.value)} required aria-describedby="report-guidance" /><small id="report-guidance">Share a clear reason. Reports go to Nudge moderators.</small><button className="button button-dark" type="submit" disabled={reportReason.trim().length < 10}>Send report</button></form> : <button className="public-milestone-report-trigger" type="button" onClick={() => setReportOpen(true)}>Report this page</button>}
      {reportStatus ? <p role="status" className="public-milestone-report-status">{reportStatus}</p> : null}
    </article> : error ? <section className="public-milestone-error" role="status"><h1>Milestone unavailable</h1><p>{error}</p></section> : <p className="public-milestone-loading" role="status">Loading shared milestone…</p>}
  </main>;
}
