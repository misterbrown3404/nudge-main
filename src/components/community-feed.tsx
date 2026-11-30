"use client";

import { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { accountRequest, type AccountUser } from "@/lib/account";

type CommunityItem = {
  id: string;
  milestoneTitle: string;
  goalTitle: string;
  category: "coding" | "gym" | "learning";
  memberName: string;
  sharedAt: string;
  sharerId?: string;
};

type FeedResponse = { items: CommunityItem[]; nextCursor: string | null };

function formatSharedDate(value: string) {
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date)
    : "Recently";
}

export function CommunityFeed() {
  const [items, setItems] = useState<CommunityItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [reportId, setReportId] = useState<string | null>(null);
  const [reportReason, setReportReason] = useState("");
  const [reportStatus, setReportStatus] = useState("");
  const [confirmBlockId, setConfirmBlockId] = useState<string | null>(null);
  const [feedNotice, setFeedNotice] = useState("");
  const [lastBlocked, setLastBlocked] = useState<{ id: string; name: string } | null>(null);
  const [viewer, setViewer] = useState<AccountUser | null>();

  const loadFeed = useCallback(async (nextCursor?: string | null, append = false) => {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams({ limit: "12" });
      if (nextCursor) query.set("cursor", nextCursor);
      const response = await fetch(`/api/public/community?${query.toString()}`, { cache: "no-store" });
      const data = await response.json() as FeedResponse & { error?: string };
      if (!response.ok) throw new Error(data.error || "The Community feed is unavailable right now.");
      setItems(previous => append ? [...previous, ...data.items] : data.items);
      setCursor(data.nextCursor);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "The Community feed is unavailable right now.");
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }, []);

  useEffect(() => {
    void loadFeed();
    let active = true;
    accountRequest<{ user: AccountUser }>("/api/auth/me").then(({ user }) => { if (active) setViewer(user); }).catch(() => { if (active) setViewer(null); });
    return () => { active = false; };
  }, [loadFeed]);

  async function logout() {
    await accountRequest("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.assign("/login/");
  }

  async function submitReport(event: React.FormEvent<HTMLFormElement>, item: CommunityItem) {
    event.preventDefault();
    setReportStatus("");
    try {
      const response = await fetch(`/api/public/milestones/${encodeURIComponent(item.id)}/report`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reportReason }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Couldn’t send the report.");
      setReportStatus("Thanks. Nudge moderators will review this milestone.");
      setReportId(null);
      setReportReason("");
    } catch (failure) {
      setReportStatus(failure instanceof Error ? failure.message : "Couldn’t send the report.");
    }
  }

  async function blockMember(item: CommunityItem) {
    if (!item.sharerId) return;
    setFeedNotice("");
    try {
      const response = await fetch(`/api/users/blocks/${encodeURIComponent(item.sharerId)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Couldn’t hide this member’s updates.");
      setItems(previous => previous.filter(value => value.sharerId !== item.sharerId));
      setLastBlocked({ id: item.sharerId, name: item.memberName });
      setConfirmBlockId(null);
      setFeedNotice(`Updates shared by ${item.memberName} are hidden for you.`);
    } catch (failure) {
      setFeedNotice(failure instanceof Error ? failure.message : "Couldn’t hide this member’s updates.");
    }
  }

  async function undoLastBlock() {
    if (!lastBlocked) return;
    try {
      const response = await fetch(`/api/users/blocks/${encodeURIComponent(lastBlocked.id)}`, { method: "DELETE" });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error || "Couldn’t restore this member’s updates.");
      setFeedNotice(`Updates shared by ${lastBlocked.name} are visible again.`);
      setLastBlocked(null);
      await loadFeed();
    } catch (failure) {
      setFeedNotice(failure instanceof Error ? failure.message : "Couldn’t restore this member’s updates.");
    }
  }

  const Page = viewer ? "div" : "main";
  const page = <Page className={`community-page${viewer ? " community-page-in-app" : ""}`} id="community-main">
    <a className="community-skip" href="#community-items">Skip to community updates</a>
    {!viewer ? <header className="community-header">
      <a className="community-wordmark" href="/" aria-label="Nudge home">nudge<span>.</span></a>
      <nav aria-label="Community navigation"><a href="/login/">Log in</a><a className="community-signin" href="/signup/">Sign up</a></nav>
    </header> : null}

    <section className="community-intro" aria-labelledby="community-title">
      <p className="community-kicker">NUDGE COMMUNITY</p>
      <h1 id="community-title">Real progress, shared by choice.</h1>
      <p>Milestones appear here only when a member chooses to share them. Each one has been confirmed by a goal reviewer. Check-in notes and photos stay private.</p>
      <a className="community-start-link" href={viewer ? "/dashboard/?createGoal=1" : "/signup/"}>{viewer ? "Start a new goal" : "Start your own goal"}</a>
      {viewer ? <a className="community-leaderboard-link" href="/leaderboard/">View goal leaderboards <span aria-hidden="true">→</span></a> : null}
    </section>

    {feedNotice ? <div className="community-notice" role="status"><span>{feedNotice}</span>{lastBlocked ? <button type="button" onClick={() => void undoLastBlock()}>Undo hide</button> : null}</div> : null}
    {error && items.length ? <div className="community-inline-error" role="alert"><p>{error}</p><button type="button" onClick={() => void loadFeed(cursor, true)}>Try loading again</button></div> : null}
    {loading ? <p className="community-loading" role="status">Loading community updates…</p> : null}
    {!loading && error && !items.length ? <section className="community-state" role="alert"><h2>Community didn’t load</h2><p>{error}</p><button type="button" className="community-primary" onClick={() => void loadFeed()}>Try again</button></section> : null}
    {!loading && !error && !items.length ? <section className="community-state"><h2>It’s quiet here for now.</h2><p>When someone chooses to share a confirmed milestone, it will appear here.</p><a className="community-primary" href="/signup/">Set your first goal</a></section> : null}

    {items.length ? <section className="community-list-section" id="community-items" aria-labelledby="community-list-title">
      <div className="community-list-heading"><div><p className="community-kicker">THE LATEST</p><h2 id="community-list-title">People showing up</h2></div><span>{items.length} updates</span></div>
      <ol className="community-list">
        {items.map(item => <li key={item.id}>
          <article className="community-card">
            <header className="community-card-byline">
              <span className="community-avatar" aria-hidden="true">{item.memberName.trim().charAt(0).toUpperCase() || "N"}</span>
              <div><strong>{item.memberName}</strong><p>{item.category} · Shared {formatSharedDate(item.sharedAt)}</p></div>
            </header>
            <p className="community-card-label">REVIEWER CONFIRMED MILESTONE</p>
            <h3>{item.milestoneTitle}</h3>
            <p className="community-card-goal">Part of <strong>{item.goalTitle}</strong></p>
            <div className="community-card-status">Confirmed by a goal reviewer</div>
            <footer className="community-card-actions">
              <a href={`/share/?shareId=${encodeURIComponent(item.id)}`}>View milestone</a>
              <button type="button" onClick={() => { setReportId(reportId === item.id ? null : item.id); setReportStatus(""); setReportReason(""); }}>Report</button>
              {item.sharerId ? <button type="button" onClick={() => setConfirmBlockId(confirmBlockId === item.id ? null : item.id)}>Hide member</button> : null}
            </footer>
            {confirmBlockId === item.id && item.sharerId ? <div className="community-card-confirm"><p>Hide future public updates shared by {item.memberName}? They won’t be notified.</p><button type="button" onClick={() => void blockMember(item)}>Hide updates</button><button type="button" onClick={() => setConfirmBlockId(null)}>Cancel</button></div> : null}
            {reportId === item.id ? <form className="community-report-form" onSubmit={event => void submitReport(event, item)}>
              <label htmlFor={`report-${item.id}`}>What should moderators review?</label>
              <textarea id={`report-${item.id}`} value={reportReason} minLength={10} maxLength={500} required onChange={event => setReportReason(event.target.value)} aria-describedby={`report-hint-${item.id}`} />
              <small id={`report-hint-${item.id}`}>Explain the concern in 10–500 characters.</small>
              <div><button type="submit" className="community-primary" disabled={reportReason.trim().length < 10}>Send report</button><button type="button" onClick={() => setReportId(null)}>Cancel</button></div>
            </form> : null}
          </article>
        </li>)}
      </ol>
      {reportStatus ? <p className="community-notice" role="status">{reportStatus}</p> : null}
      {cursor ? <button type="button" className="community-primary community-more" disabled={loadingMore} onClick={() => void loadFeed(cursor, true)}>{loadingMore ? "Loading more…" : "Show more milestones"}</button> : null}
    </section> : null}
    <footer className="community-footer"><a href="/">Nudge</a><span>Progress is personal. Sharing is always your choice.</span></footer>
  </Page>;
  return viewer ? <AppShell user={viewer} onLogout={() => void logout()}>{page}</AppShell> : page;
}
