"use client";

import { useState } from "react";
import { Eye, EyeOff, LockKeyhole, ShieldCheck } from "lucide-react";
import { accountRequest, liveAccounts } from "@/lib/account";

export function AdminLogin() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!liveAccounts) {
      setError("Administrator sign-in is not enabled in this build.");
      return;
    }
    setBusy(true);
    try {
      await accountRequest<{ next: string }>("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ email: email.trim(), password, next: "/admin/" }),
      });
      setPassword("");
      try {
        await accountRequest("/api/admin/overview");
      } catch (accessError) {
        await accountRequest("/api/auth/logout", { method: "POST" }).catch(() => undefined);
        if (accessError instanceof Error && accessError.message.includes("Administrator access")) {
          throw new Error("This account does not have administrator access. Ask an authorized operator to grant it, then try again.");
        }
        throw accessError;
      }
      window.location.assign("/admin/");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Unable to sign in. Try again.");
      setBusy(false);
    }
  }

  return <main className="admin-login-page">
    <header className="admin-login-header"><a className="admin-top-brand" href="/admin/">nudge<span aria-hidden="true">.</span><span>ADMIN CONSOLE</span></a><a href="/">Back to Nudge</a></header>
    <section className="admin-login-card" aria-labelledby="admin-login-title">
      <span className="admin-login-icon"><ShieldCheck size={24} aria-hidden="true" /></span>
      <p className="admin-kicker">RESTRICTED WORKSPACE</p>
      <h1 id="admin-login-title">Administrator sign-in</h1>
      <p className="admin-login-intro">Use your existing Nudge account with administrator access.</p>
      {!liveAccounts ? <p className="admin-login-build-note" role="status">Sign-in is unavailable in this preview build.</p> : null}
      <form className="admin-login-form" onSubmit={event => void submit(event)}>
        {error ? <p className="admin-login-error" role="alert">{error}</p> : null}
        <div className="admin-login-field"><label htmlFor="admin-email">Email address</label><input id="admin-email" type="email" name="email" autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false} required maxLength={254} value={email} onChange={event => setEmail(event.target.value)} disabled={!liveAccounts || busy} /></div>
        <div className="admin-login-field"><label htmlFor="admin-password">Password</label><div className="admin-login-password"><input id="admin-password" type={showPassword ? "text" : "password"} name="password" autoComplete="current-password" required maxLength={128} value={password} onChange={event => setPassword(event.target.value)} disabled={!liveAccounts || busy} /><button type="button" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)} disabled={!liveAccounts || busy}>{showPassword ? <EyeOff size={19} /> : <Eye size={19} />}</button></div></div>
        <button className="admin-login-submit" type="submit" disabled={!liveAccounts || busy}><LockKeyhole size={18} aria-hidden="true" />{busy ? "Checking access…" : "Sign in to admin"}</button>
      </form>
      <p className="admin-login-privacy">Passwords are checked by Nudge sign-in and are never shown in the admin console.</p>
    </section>
    <footer className="admin-login-footer">Nudge administrator access is assigned separately from a standard account.</footer>
  </main>;
}
