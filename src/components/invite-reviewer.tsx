"use client";

import { useEffect, useState } from "react";
import { AccountFooter, AccountHeader } from "./auth-screen";
import { accountRequest, liveAccounts } from "@/lib/account";

export function InviteReviewer() {
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [goalId, setGoalId] = useState("");

  useEffect(() => {
    const value = new URLSearchParams(window.location.search).get("token") || "";
    setToken(value);
  }, []);

  async function accept() {
    setBusy(true); setError(""); setMessage("");
    try {
      const data = await accountRequest<{ ok: boolean; goalId: string; role: "reviewer" | "participant" }>(`/api/invitations/${encodeURIComponent(token)}/accept`, { method: "POST" });
      setGoalId(data.goalId);
      setMessage(data.role === "participant"
        ? "You joined this goal as a participant. Set up your own schedule and build your progress."
        : "Invitation accepted. You can now review private evidence assigned to you.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t accept this invitation.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="auth-page"><a className="skip-link" href="#invite-main">Skip to invitation</a><AccountHeader /><main className="account-home" id="invite-main"><p className="auth-kicker">GOAL INVITATION</p><h1>Join a friend’s goal.</h1>
    {!liveAccounts ? <><p className="auth-intro">This is a design preview. Invitation acceptance is available only in the local authenticated application.</p><a className="button button-dark" href="/login/">Go to login preview</a></> : !token ? <p role="alert" className="auth-error-summary">This invitation link is missing its token.</p> : <div className="invite-accept-card">
      {error ? <p role="alert" className="auth-error-summary">{error}<br /><a href="/login/">Log in</a></p> : null}
      {message ? <p className="account-notice" role="status">{message} <a href="/dashboard/">Open Dashboard</a></p> : null}
      {!message ? <><p className="auth-intro">Sign in with the invited email to accept. Your role and access are set by the goal owner’s invitation.</p><button className="button button-dark" type="button" disabled={busy} onClick={() => void accept()}>{busy ? "Accepting…" : "Accept invitation"}</button></> : null}
      {goalId ? <p className="auth-field-hint">Goal reference: {goalId}</p> : null}
    </div>}</main><AccountFooter /></div>;
}
