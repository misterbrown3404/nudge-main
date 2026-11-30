"use client";

import { useState } from "react";
import { accountRequest } from "@/lib/account";

type ActivityResult = {
  repository: string;
  since: string;
  until: string;
  qualifyingCommits: number;
  verifiedAchievement: false;
};

function dateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

export function GithubActivitySync({ goalId, repository }: { goalId: string; repository: string }) {
  const [result, setResult] = useState<ActivityResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function syncRecentActivity() {
    const until = new Date();
    const since = new Date(until.getTime() - 7 * 24 * 60 * 60 * 1000);
    setLoading(true); setError(""); setResult(null);
    try {
      const response = await accountRequest<ActivityResult>(`/api/goals/${goalId}/github/reconcile`, {
        method: "POST",
        body: JSON.stringify({ since: since.toISOString(), until: until.toISOString() }),
      });
      if (!response || response.verifiedAchievement !== false || !Number.isSafeInteger(response.qualifyingCommits)) {
        throw new Error("GitHub returned an unexpected activity summary. Try again later.");
      }
      setResult(response);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "GitHub activity could not be checked. Try again.");
    } finally { setLoading(false); }
  }

  return <section className="github-activity-sync" aria-labelledby="github-activity-heading">
    <div className="account-section-head"><div><p className="auth-kicker">CODING ACTIVITY</p><h3 id="github-activity-heading">GitHub activity</h3></div></div>
    <p>Check this goal’s selected repository for commits from the last rolling seven days. Nudge records commit metadata to prevent duplicate counts; commit messages aren’t stored in plain text.</p>
    <button className="button button-dark" type="button" onClick={() => void syncRecentActivity()} disabled={loading}>
      {loading ? "Checking GitHub…" : "Sync last 7 days"}
    </button>
    {loading ? <p className="github-activity-state" role="status">Checking {repository}…</p> : null}
    {error ? <p className="github-activity-error" role="alert">{error}</p> : null}
    {result ? <div className="github-activity-result" role="status">
      <strong>{result.qualifyingCommits} {result.qualifyingCommits === 1 ? "commit" : "commits"} found</strong>
      <span>{result.repository}</span>
      <small>{dateTime(result.since)} – {dateTime(result.until)}</small>
      <p>This is an activity signal only. It does not verify an achievement or create progress, a missed check-in, or a strike. Keep using check-ins and reviewer confirmation for goal progress.</p>
    </div> : null}
  </section>;
}
