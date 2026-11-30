"use client";

import { useEffect, useMemo, useState } from "react";
import { AppShell } from "@/components/app-shell";
import { accountRequest, liveAccounts, type AccountUser, type GoalLeaderboard, type GoalSummary } from "@/lib/account";

export function LeaderboardScreen() {
  const [user, setUser] = useState<AccountUser | null>(null);
  const [goals, setGoals] = useState<GoalSummary[]>([]);
  const [selectedGoalId, setSelectedGoalId] = useState("");
  const [leaderboard, setLeaderboard] = useState<GoalLeaderboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [savingOptIn, setSavingOptIn] = useState(false);
  const [error, setError] = useState("");
  const [requestVersion, setRequestVersion] = useState(0);

  const eligibleGoals = useMemo(() => goals.filter(goal => goal.user_role === "owner" || goal.user_role === "participant"), [goals]);
  const selectedGoal = eligibleGoals.find(goal => goal.id === selectedGoalId) || null;

  useEffect(() => {
    if (!liveAccounts) { setLoading(false); return; }
    let active = true;
    setLoading(true);
    Promise.all([
      accountRequest<{ user: AccountUser }>("/api/auth/me"),
      accountRequest<{ goals: GoalSummary[] }>("/api/goals"),
    ]).then(([account, result]) => {
      if (!active) return;
      const eligible = result.goals.filter(goal => goal.user_role === "owner" || goal.user_role === "participant");
      setUser(account.user);
      setGoals(eligible);
      setSelectedGoalId(current => eligible.some(goal => goal.id === current) ? current : eligible[0]?.id || "");
      setError("");
    }).catch(failure => {
      if (active) setError(failure instanceof Error ? failure.message : "Couldn’t load your goals.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!liveAccounts || !selectedGoalId) { setLeaderboard(null); return; }
    let active = true;
    setRefreshing(true);
    setError("");
    accountRequest<{ leaderboard: GoalLeaderboard }>(`/api/goals/${selectedGoalId}/leaderboard`)
      .then(result => { if (active) setLeaderboard(result.leaderboard); })
      .catch(failure => { if (active) setError(failure instanceof Error ? failure.message : "Couldn’t load this goal’s standings."); })
      .finally(() => { if (active) { setLoading(false); setRefreshing(false); } });
    return () => { active = false; };
  }, [selectedGoalId, requestVersion]);

  async function updateOptIn(optIn: boolean) {
    if (!selectedGoal) return;
    setSavingOptIn(true);
    setError("");
    try {
      await accountRequest(`/api/goals/${selectedGoal.id}/leaderboard-opt-in`, { method: "PUT", body: JSON.stringify({ optIn }) });
      setGoals(current => current.map(goal => goal.id === selectedGoal.id ? { ...goal, leaderboardOptIn: optIn } : goal));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t update your leaderboard choice.");
    } finally { setSavingOptIn(false); }
  }

  async function logout() {
    try { await accountRequest("/api/auth/logout", { method: "POST" }); }
    finally { window.location.assign("/login/"); }
  }

  if (!liveAccounts) return <main className="leaderboard-preview"><p className="auth-kicker">NUDGE LEADERBOARD</p><h1>Progress, shared with your goal members.</h1><p>Sign in to see eligible standings within a goal you own or joined as a participant. Opt-in is separate for every goal.</p><a className="button button-dark" href="/login/">Log in to continue</a></main>;
  if (!user && loading) return <main className="leaderboard-preview"><p role="status">Loading your goal leaderboards…</p></main>;
  if (!user && error) return <main className="leaderboard-preview"><p role="alert" className="auth-error-summary">{error}</p><a className="button button-dark" href="/login/">Log in</a></main>;
  if (!user) return null;

  return <AppShell user={user} onLogout={() => void logout()}>
    <div className="today-page leaderboard-page">
      <header className="leaderboard-screen-heading">
        <p className="auth-kicker">YOUR GOALS · YOUR CHOICE</p>
        <h1>Goal leaderboards</h1>
        <p>Compare verified scheduled progress with members of a shared goal. Your check-ins, evidence, and public profile stay private.</p>
      </header>

      {error ? <p role="alert" className="auth-error-summary">{error} <button type="button" onClick={() => setRequestVersion(value => value + 1)}>Try again</button></p> : null}
      {loading && !eligibleGoals.length ? <p role="status" className="auth-field-hint">Loading your goals…</p> : null}
      {!loading && !eligibleGoals.length ? <section className="leaderboard-screen-empty"><h2>No eligible shared goals yet</h2><p>Goal standings are available to owners and participants. Join a goal as a participant, then choose whether to opt in.</p><a className="button button-dark" href="/dashboard/">Open your goals</a></section> : null}

      {selectedGoal ? <>
        <section className="leaderboard-goal-picker" aria-label="Choose a goal">
          <label htmlFor="leaderboard-goal">Goal</label>
          <select id="leaderboard-goal" value={selectedGoal.id} onChange={event => { setSelectedGoalId(event.target.value); setLeaderboard(null); }}>
            {eligibleGoals.map(goal => <option key={goal.id} value={goal.id}>{goal.title} · {goal.user_role === "owner" ? "Owner" : "Participant"}</option>)}
          </select>
          <span>{selectedGoal.category} · {selectedGoal.status}</span>
        </section>

        <section className="leaderboard-opt-in" aria-labelledby="leaderboard-screen-opt-in">
          <div><p className="auth-kicker">YOUR PRIVACY CHOICE</p><h2 id="leaderboard-screen-opt-in">Choose whether to join</h2><p>When you opt in, goal members may see your display name and aggregate score for this goal only. Your check-ins, evidence, and public profile remain private.</p></div>
          <label className="leaderboard-toggle"><input type="checkbox" checked={Boolean(selectedGoal.leaderboardOptIn)} disabled={savingOptIn} onChange={event => void updateOptIn(event.target.checked)} /><span>Include me in this goal’s leaderboard</span></label>
        </section>

        <section className="goal-leaderboard" aria-labelledby="goal-leaderboard-heading">
          <div className="account-section-head"><div><p className="auth-kicker">GOAL-SCOPED RANKINGS</p><h2 id="goal-leaderboard-heading">{selectedGoal.title}</h2></div><button type="button" className="leaderboard-refresh" disabled={refreshing} onClick={() => setRequestVersion(value => value + 1)}>{refreshing ? "Refreshing…" : "Refresh standings"}</button></div>
          <p className="goal-leaderboard-explainer">Scores use reviewer-confirmed scheduled check-ins from a rolling 28-day window after a seven-day local wait. Open reviews and disputes are held; corrections and matured dates without a submission count as zero. Rankings never create penalties.</p>
          {refreshing ? <p role="status" className="auth-field-hint">Loading this goal’s standings…</p> : error ? <p role="alert" className="auth-field-error">{error}</p> : leaderboard?.available ? <ol className="goal-leaderboard-list" aria-label="Ranked goal participants">{leaderboard.entries.map(entry => <li key={entry.memberId}><span className="leaderboard-rank" aria-label={`Rank ${entry.rank}`}>{entry.rank}</span><div className="leaderboard-member"><strong>{entry.name}</strong><small>{entry.confirmedOccurrences} of {entry.eligibleOccurrences} eligible scheduled check-ins confirmed</small></div><strong className="leaderboard-score">{entry.scorePercent}%</strong></li>)}</ol> : leaderboard ? <p className="goal-leaderboard-empty">Standings will appear when at least two opted-in goal members meet the history requirement: four eligible scheduled check-ins spanning at least 14 local days.</p> : null}
        </section>
      </> : null}
    </div>
  </AppShell>;
}
