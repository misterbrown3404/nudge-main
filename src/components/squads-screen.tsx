"use client";

import { useEffect, useMemo, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { accountRequest, liveAccounts, type AccountUser, type GoalDetail, type GoalSummary } from "@/lib/account";

export function SquadsScreen() {
  const [user, setUser] = useState<AccountUser | null>(null);
  const [goals, setGoals] = useState<GoalSummary[]>([]);
  const [selectedGoalId, setSelectedGoalId] = useState("");
  const [detail, setDetail] = useState<GoalDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [detailLoading, setDetailLoading] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const sharedGoals = useMemo(() => goals.filter(goal => Number(goal.member_count || 0) > 1), [goals]);
  const selectedGoal = sharedGoals.find(goal => goal.id === selectedGoalId) || null;

  useEffect(() => {
    if (!liveAccounts) { setLoading(false); return; }
    let active = true;
    setLoading(true);
    Promise.all([
      accountRequest<{ user: AccountUser }>("/api/auth/me"),
      accountRequest<{ goals: GoalSummary[] }>("/api/goals"),
    ]).then(([account, result]) => {
      if (!active) return;
      const eligible = result.goals.filter(goal => Number(goal.member_count || 0) > 1);
      setUser(account.user);
      setGoals(result.goals);
      setSelectedGoalId(current => eligible.some(goal => goal.id === current) ? current : eligible[0]?.id || "");
      setError("");
    }).catch(failure => {
      if (active) setError(failure instanceof Error ? failure.message : "Couldn’t load your shared goals.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [reload]);

  useEffect(() => {
    if (!liveAccounts || !selectedGoalId) { setDetail(null); return; }
    let active = true;
    setDetailLoading(true);
    setError("");
    accountRequest<{ goal: GoalDetail }>(`/api/goals/${selectedGoalId}`)
      .then(result => { if (active) setDetail(result.goal); })
      .catch(failure => { if (active) setError(failure instanceof Error ? failure.message : "Couldn’t load this squad."); })
      .finally(() => { if (active) setDetailLoading(false); });
    return () => { active = false; };
  }, [selectedGoalId, reload]);

  async function logout() {
    try { await accountRequest("/api/auth/logout", { method: "POST" }); }
    finally { window.location.assign("/login/"); }
  }

  if (!liveAccounts) return <main className="squads-preview"><p className="auth-kicker">NUDGE SQUADS</p><h1>Keep your goals moving together.</h1><p>Sign in to see shared goals you own or joined and the progress each member has chosen to share within that goal.</p><a className="button button-dark" href="/login/">Log in to continue</a></main>;
  if (!user && loading) return <main className="squads-preview"><p role="status">Loading your squads…</p></main>;
  if (!user && error) return <main className="squads-preview"><p role="alert" className="auth-error-summary">{error}</p><a className="button button-dark" href="/login/">Log in</a></main>;
  if (!user) return null;

  return <AppShell user={user} onLogout={() => void logout()}>
    <div className="today-page squads-page">
      <header className="squads-screen-heading">
        <p className="auth-kicker">ACCOUNTABILITY, TOGETHER</p>
        <h1>Your squads</h1>
        <p>Shared goals give each member their own schedule and progress. Members can see confirmed check-in counts here; evidence and review notes stay private.</p>
      </header>
      {error ? <p role="alert" className="auth-error-summary">{error} <button type="button" onClick={() => setReload(value => value + 1)}>Try again</button></p> : null}
      {loading && !sharedGoals.length ? <p role="status" className="auth-field-hint">Loading your shared goals…</p> : null}
      {!loading && !sharedGoals.length ? <section className="squads-empty"><h2>No shared goals yet</h2><p>Create a goal and invite a friend as a participant, or accept an invitation to join someone else’s goal.</p><a className="button button-dark" href="/dashboard/">Open your goals</a></section> : null}
      {sharedGoals.length ? <div className="squads-layout">
        <section className="squads-goal-list" aria-labelledby="squads-list-heading">
          <div className="account-section-head"><div><p className="auth-kicker">YOUR SHARED GOALS</p><h2 id="squads-list-heading">Squads</h2></div><span>{sharedGoals.length}</span></div>
          {sharedGoals.map(goal => <button key={goal.id} type="button" className={`squads-goal-card${goal.id === selectedGoalId ? " is-selected" : ""}`} aria-pressed={goal.id === selectedGoalId} onClick={() => { setSelectedGoalId(goal.id); setDetail(null); }}>
            <span className="squads-goal-category">{goal.category} · {goal.user_role}</span><strong>{goal.title}</strong><span>{goal.confirmed} confirmed check-ins · {goal.member_count} members</span>
          </button>)}
        </section>
        {selectedGoal ? <section className="squad-detail" aria-labelledby="squad-detail-heading">
          <p className="auth-kicker">{selectedGoal.category.toUpperCase()} · {selectedGoal.status}</p>
          <h2 id="squad-detail-heading">{selectedGoal.title}</h2>
          <p className="squad-privacy-note">Only confirmed counts are shared. Evidence, check-in notes, and reviewer comments remain private to the submitter and assigned reviewer.</p>
          {detailLoading ? <p role="status" className="auth-field-hint">Loading members…</p> : detail ? <>
            <ul className="squad-member-list">{detail.members.map(member => <li key={member.id} className={member.id === user.id ? "is-you" : ""}>
              <span className="squad-member-avatar" aria-hidden="true">{member.name.trim().charAt(0).toUpperCase() || "N"}</span>
              <span className="squad-member-copy"><strong>{member.name}{member.id === user.id ? " · You" : ""}</strong><small>{member.role === "owner" ? "Goal owner" : member.role === "participant" ? "Goal participant" : "Reviewer"}</small></span>
              {member.role === "reviewer" ? <span className="squad-reviewer-label">Reviews evidence</span> : <strong className="squad-member-progress">{member.confirmed || 0}<small>confirmed</small></strong>}
            </li>)}</ul>
            <a className="button button-dark" href="/dashboard/">Open goal details</a>
          </> : null}
        </section> : null}
      </div> : null}
    </div>
  </AppShell>;
}
