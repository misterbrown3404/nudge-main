"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { accountRequest, liveAccounts, type AccountUser } from "@/lib/account";
import { AppShell } from "./app-shell";

type VisibilityShare = {
  id: string;
  goalId: string;
  milestoneId: string;
  goalTitle: string;
  milestoneTitle: string;
  createdAt: string;
  communityPublished: boolean;
};
type BlockedMember = { id: string; name: string; blockedAt: string };
type VisibilityData = { shares: VisibilityShare[]; blockedMembers: BlockedMember[] };

export function VisibilitySettings() {
  const router = useRouter();
  const [user, setUser] = useState<AccountUser | null>(null);
  const [data, setData] = useState<VisibilityData | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busyId, setBusyId] = useState("");
  const [confirmRevokeId, setConfirmRevokeId] = useState("");

  const load = useCallback(async () => {
    setError("");
    const result = await accountRequest<VisibilityData>("/api/users/visibility");
    setData(result);
  }, []);

  useEffect(() => {
    if (!liveAccounts) return;
    let active = true;
    accountRequest<{ user: AccountUser }>("/api/auth/me")
      .then(async result => {
        if (!active) return;
        if (!result.user.onboardingComplete) {
          router.replace("/onboarding/");
          return;
        }
        setUser(result.user);
        const visibility = await accountRequest<VisibilityData>("/api/users/visibility");
        if (active) setData(visibility);
      })
      .catch(failure => {
        if (active) setError(failure instanceof Error ? failure.message : "Couldn’t load your visibility settings.");
      });
    return () => { active = false; };
  }, [router]);

  async function updateShare(share: VisibilityShare, action: "unpublish" | "revoke") {
    const key = `${share.goalId}:${share.milestoneId}`;
    setBusyId(key); setError(""); setStatus("");
    try {
      const endpoint = action === "unpublish"
        ? `/api/goals/${share.goalId}/milestones/${share.milestoneId}/community`
        : `/api/goals/${share.goalId}/milestones/${share.milestoneId}/share`;
      await accountRequest(endpoint, { method: "DELETE" });
      setConfirmRevokeId("");
      setStatus(action === "unpublish"
        ? `“${share.milestoneTitle}” was removed from Community. Its share link is still active.`
        : `The public link for “${share.milestoneTitle}” was revoked.`);
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t update this share. Try again.");
    } finally { setBusyId(""); }
  }

  async function unblock(member: BlockedMember) {
    setBusyId(member.id); setError(""); setStatus("");
    try {
      await accountRequest(`/api/users/blocks/${encodeURIComponent(member.id)}`, { method: "DELETE" });
      setStatus(`${member.name} is no longer hidden from your signed-in Community feed.`);
      await load();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t update hidden members. Try again.");
    } finally { setBusyId(""); }
  }

  if (!liveAccounts) return <main className="visibility-preview"><p className="auth-kicker">YOUR ACCOUNT</p><h1>Sharing and visibility</h1><p>Visibility controls appear here when the account service is enabled.</p><a className="button button-dark" href="/login/">Log in</a></main>;
  if (!user) return <main className="visibility-loading" aria-live="polite">{error ? <section role="alert"><h1>Couldn’t load visibility settings</h1><p>{error}</p><a href="/login/">Log in</a></section> : <p>Loading your visibility settings…</p>}</main>;

  return <AppShell user={user} onLogout={async () => { await accountRequest("/api/auth/logout", { method: "POST" }).catch(() => undefined); window.location.assign("/login/"); }}>
    <div className="visibility-page">
      <header className="visibility-heading">
        <p className="auth-kicker">YOUR ACCOUNT</p>
        <h1>Sharing and visibility</h1>
        <p>Review what you’ve chosen to share and which members you’ve hidden. Changes here affect your public links and signed-in Community feed.</p>
        <a href="/community/">Back to Community</a>
      </header>
      {error ? <div className="visibility-message is-error" role="alert"><span>{error}</span><button type="button" onClick={() => void load()}>Try again</button></div> : null}
      {status ? <p className="visibility-message" role="status">{status}</p> : null}
      {!data ? <p className="visibility-loading" role="status">Loading sharing choices…</p> : <>
        <section className="visibility-section" aria-labelledby="visibility-shares-title">
          <div className="visibility-section-heading"><div><p className="auth-kicker">PUBLIC MILESTONES</p><h2 id="visibility-shares-title">Your active shares</h2></div><span>{data.shares.length}</span></div>
          <p className="visibility-section-intro">A share link can be opened by anyone who has it. Community publication is shown separately. This list never displays the secret part of your link.</p>
          {data.shares.length ? <ul className="visibility-list">{data.shares.map(share => {
            const key = `${share.goalId}:${share.milestoneId}`;
            return <li className="visibility-card" key={share.id}>
              <div className="visibility-card-copy"><p>{share.goalTitle}</p><h3>{share.milestoneTitle}</h3><span className="visibility-badge">{share.communityPublished ? "In Community" : "Link active · not in Community"}</span></div>
              <div className="visibility-card-actions">
                {share.communityPublished ? <button type="button" className="visibility-secondary" disabled={Boolean(busyId)} onClick={() => void updateShare(share, "unpublish")}>{busyId === key ? "Saving…" : "Remove from Community"}</button> : null}
                {confirmRevokeId === share.id ? <div className="visibility-confirm" role="group" aria-label={`Confirm revoking ${share.milestoneTitle} link`}><p>Anyone using this link will lose access. You can create a new link later.</p><button type="button" className="visibility-danger" disabled={Boolean(busyId)} onClick={() => void updateShare(share, "revoke")}>{busyId === key ? "Revoking…" : "Revoke public link"}</button><button type="button" className="visibility-secondary" disabled={Boolean(busyId)} onClick={() => setConfirmRevokeId("")}>Keep link</button></div> : <button type="button" className="visibility-danger" disabled={Boolean(busyId)} onClick={() => setConfirmRevokeId(share.id)}>Revoke public link</button>}
              </div>
            </li>;
          })}</ul> : <div className="visibility-empty"><h3>No active public links</h3><p>When you create a milestone share link, you can review and revoke it here.</p><a href="/dashboard/">Go to your goals</a></div>}
        </section>
        <section className="visibility-section" aria-labelledby="visibility-blocks-title">
          <div className="visibility-section-heading"><div><p className="auth-kicker">YOUR COMMUNITY</p><h2 id="visibility-blocks-title">Hidden members</h2></div><span>{data.blockedMembers.length}</span></div>
          <p className="visibility-section-intro">Hidden members’ public milestones are removed from your signed-in feed. They aren’t notified. This does not change anyone’s goals or review history.</p>
          {data.blockedMembers.length ? <ul className="visibility-list">{data.blockedMembers.map(member => <li className="visibility-card visibility-member" key={member.id}><div className="visibility-card-copy"><h3>{member.name}</h3><p>Hidden from your feed</p></div><button type="button" className="visibility-secondary" disabled={Boolean(busyId)} onClick={() => void unblock(member)}>{busyId === member.id ? "Saving…" : "Unhide member"}</button></li>)}</ul> : <div className="visibility-empty"><h3>No hidden members</h3><p>If you hide someone from Community, you can undo that choice here.</p></div>}
        </section>
      </>}
    </div>
  </AppShell>;
}
