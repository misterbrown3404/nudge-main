"use client";

import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { BookOpen, Code2, Dumbbell, Eye, EyeOff, ImagePlus, Info, LockKeyhole, Sprout, UserRound, Users, X } from "lucide-react";
import { authPreviewCopy, validateAuthPreview, type AuthErrors, type AuthFields, type AuthMode } from "@/lib/auth-preview";
import { accountRequest, liveAccounts } from "@/lib/account";

const subscribe = () => () => {};
function GoogleMark() { return <svg width="21" height="21" viewBox="0 0 48 48" aria-hidden="true"><path fill="#4285F4" d="M43.6 24.5c0-1.5-.1-2.9-.4-4.4H24v8.4h11a9.4 9.4 0 0 1-4.1 6.2v5.2h6.7c3.9-3.6 6-8.9 6-15.4Z"/><path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.9l-6.7-5.2c-1.8 1.2-4.1 1.9-6.8 1.9-5.3 0-9.8-3.6-11.4-8.4H5.7v5.4A20.4 20.4 0 0 0 24 44Z"/><path fill="#FBBC05" d="M12.6 27.4a12.2 12.2 0 0 1 0-7.8v-5.4H5.7a20.3 20.3 0 0 0 0 18.6l6.9-5.4Z"/><path fill="#EA4335" d="M24 11.2c3 0 5.7 1 7.8 3l5.9-5.9A19.6 19.6 0 0 0 24 3 20.4 20.4 0 0 0 5.7 14.2l6.9 5.4A12.1 12.1 0 0 1 24 11.2Z"/></svg>; }
export function AccountHeader() { return <header className="auth-topbar"><a className="wordmark" href="/" aria-label="Nudge home"><span className="brand-symbol" aria-hidden="true"><i /><i /><i /></span>nudge<span className="brand-period">.</span></a><a href="/" className="auth-home-link">Back to Nudge</a></header>; }
export function AccountFooter() { return <footer className="auth-footer"><span>© 2026 Nudge. Small steps count.</span><a href="/integrations/">Explore our integrations</a></footer>; }

export function AuthScreen({ mode }: { mode: AuthMode }) {
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const [fields, setFields] = useState<AuthFields>({ name: "", email: "", password: "" });
  const [errors, setErrors] = useState<AuthErrors>({});
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [failure, setFailure] = useState("");
  const [googleReady, setGoogleReady] = useState(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoUrl, setPhotoUrl] = useState("");
  const [registered, setRegistered] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const id = useId();
  const copy = authPreviewCopy[mode];
  useEffect(() => {
    if (!liveAccounts) return;
    let active = true;
    accountRequest<{ google: boolean }>("/api/auth/config").then(value => { if (active) setGoogleReady(value.google); }).catch(() => {});
    const reason = new URLSearchParams(window.location.search).get("authError");
    if (reason) setFailure(reason === "account_exists" ? "An account already uses that email. Sign in with your existing password. Google account linking is not available yet." : reason === "google_unavailable" ? "Google sign-in is not configured yet. You can use email to continue." : reason === "account_suspended" ? "This account is suspended. Contact support if you believe this is a mistake." : "Google sign-in did not finish. Please try again, or use email.");
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!photo) { setPhotoUrl(""); return; }
    const url = URL.createObjectURL(photo);
    setPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  function update(field: keyof AuthFields, value: string) {
    setFields(previous => ({ ...previous, [field]: value }));
    setErrors(previous => ({ ...previous, [field]: undefined }));
    setStatus(""); setFailure("");
  }
  function choosePhoto(file?: File) {
    setFailure("");
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
      setFailure("Choose a JPEG, PNG, or WebP photo under 2 MB.");
      if (fileInput.current) fileInput.current.value = "";
      return;
    }
    setPhoto(file);
  }
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (registered) return;
    const next = validateAuthPreview(mode, fields);
    setErrors(next); setStatus(""); setFailure("");
    const first = (["name", "email", "password"] as const).find(field => next[field]);
    if (first) { form.current?.querySelector<HTMLInputElement>(`[data-field="${first}"]`)?.focus(); return; }
    if (mode === "recovery") { setStatus("Password recovery is not connected to an email service yet. No recovery email was sent."); return; }
    if (!liveAccounts) {
      if (mode === "signup") { setFields(previous => ({ ...previous, password: "" })); window.location.assign("/onboarding/"); }
      else setStatus("This is a design preview. No sign-in request was sent and you haven’t been signed in.");
      return;
    }
    setBusy(true);
    try {
      const requestedNext = mode === "login" ? new URLSearchParams(window.location.search).get("next") : null;
      const next = requestedNext === "/dashboard/?createGoal=1" || requestedNext === "/dashboard/" || requestedNext === "/admin/" ? requestedNext : undefined;
      const result = await accountRequest<{ next: string }>(`/api/auth/${mode === "signup" ? "register" : "login"}`, {
        method: "POST",
        body: JSON.stringify({ ...fields, ...(next ? { next } : {}) }),
      });
      if (mode === "signup" && photo) {
        try {
          await accountRequest("/api/profile/avatar", { method: "PUT", headers: { "Content-Type": photo.type }, body: photo });
        } catch {
          setRegistered(true);
          setStatus("Your account is ready, but the photo didn’t upload. Continue to profile setup and add it there.");
          setBusy(false);
          return;
        }
      }
      setFields(previous => ({ ...previous, password: "" })); window.location.assign(result.next);
    } catch (error) { setFailure(error instanceof Error ? error.message : "Unable to continue. Try again."); setBusy(false); }
  }
  return <div className="auth-page">
    <a className="skip-link" href="#auth-main">Skip to account form</a><AccountHeader />
    <main className="auth-layout" id="auth-main">
      <section className="auth-form-panel" aria-labelledby="auth-title">
        <nav className="auth-switch" aria-label="Account pages"><a href="/signup/" aria-current={mode === "signup" ? "page" : undefined}>Sign up</a><a href="/login/" aria-current={mode === "login" ? "page" : undefined}>Log in</a></nav>
        <p className="auth-kicker">{mode === "recovery" ? "A LITTLE RESET. KEEP GOING." : mode === "login" ? "GOOD TO SEE YOU AGAIN." : "YOUR NEXT CHAPTER STARTS SMALL."}</p>
        <h1 id="auth-title">{copy.title}</h1><p className="auth-intro">{mode === "signup" ? "Make it official. Then choose your goals and give your new beginning a little personality." : copy.description}</p>
        {mode === "signup" ? <ol className="registration-path" aria-label="Registration journey"><li aria-current="step"><span>1</span>Account</li><li><span>2</span>Your goals</li><li><span>3</span>About you</li></ol> : null}
        {!liveAccounts ? <div className="auth-preview-note" id={`${id}-preview`}><Info size={20} /><div><strong>Design preview</strong><p>Use example details. You can explore onboarding; no account is created and nothing is sent or saved.</p></div></div> : null}
        {mode !== "recovery" ? <><button type="button" className="auth-google" disabled={!hydrated || !liveAccounts || !googleReady || busy} onClick={() => window.location.assign("/api/auth/google/")}><GoogleMark />Continue with Google</button><p className="auth-field-hint">{liveAccounts ? googleReady ? "Google sign-in only connects your identity. Sharing is a separate choice." : "Google sign-in will be available once setup is complete. Email works below." : "Google sign-in is shown here for preview."}</p><div className="auth-divider"><span>or continue with email</span></div></> : null}
        {!hydrated ? <p className="auth-loading-notice">Getting the form ready. If it stays unavailable, enable JavaScript and reload.</p> : null}
        <form ref={form} className="auth-form" noValidate method="post" onSubmit={submit} aria-describedby={!liveAccounts ? `${id}-preview` : undefined} aria-busy={busy}>
          {Object.values(errors).some(Boolean) ? <p className="auth-error-summary" role="alert">Check the highlighted fields. Your details haven’t been sent.</p> : null}
          {failure ? <p className="auth-error-summary" role="alert">{failure}</p> : null}
          {registered ? <div className="auth-registration-complete"><p className="auth-review-status" role="status"><Info size={19} />{status}</p><button type="button" className="button button-dark auth-submit" onClick={() => window.location.assign("/onboarding/")}>Continue to profile setup</button></div> : <>
          {mode === "signup" ? <><div className="auth-field"><label htmlFor={`${id}-name`}>Choose a display name</label><input id={`${id}-name`} data-field="name" autoComplete="nickname" value={fields.name} onChange={event => update("name", event.target.value)} placeholder="Your public display name" maxLength={80} disabled={!hydrated || busy} required aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? `${id}-name-error` : `${id}-name-hint`} />{errors.name ? <p className="auth-field-error" id={`${id}-name-error`}>{errors.name}</p> : <p className="auth-field-hint" id={`${id}-name-hint`}>This is the name shown with progress you choose to share. You can change it later.</p>}</div>
            <div className="auth-field"><span className="auth-label">Profile photo <span className="optional-label">(optional)</span></span><div className="profile-photo-row"><div className="profile-photo">{photoUrl ? <img src={photoUrl} alt="Selected profile photo preview" /> : <UserRound size={32} />}</div><div><label className="photo-upload" htmlFor={`${id}-photo`}><ImagePlus size={18} />{photo ? "Change photo" : "Add a photo"}<input ref={fileInput} id={`${id}-photo`} type="file" accept="image/jpeg,image/png,image/webp" onChange={event => choosePhoto(event.target.files?.[0])} disabled={!hydrated || busy} /></label><p className="auth-field-hint">Optional · JPEG, PNG, WebP · up to 2 MB</p>{photo ? <button className="photo-remove" type="button" onClick={() => { setPhoto(null); if (fileInput.current) fileInput.current.value = ""; }} disabled={busy}><X size={15} />Remove photo</button> : null}</div></div></div></> : null}
          <div className="auth-field"><label htmlFor={`${id}-email`}>Email address</label><input id={`${id}-email`} data-field="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} value={fields.email} onChange={event => update("email", event.target.value)} placeholder="you@example.com" maxLength={254} disabled={!hydrated || busy} required aria-invalid={Boolean(errors.email)} aria-describedby={errors.email ? `${id}-email-error` : undefined} />{errors.email ? <p className="auth-field-error" id={`${id}-email-error`}>{errors.email}</p> : null}</div>
          {mode !== "recovery" ? <div className="auth-field"><div className="auth-label-row"><label htmlFor={`${id}-password`}>Password</label>{mode === "login" ? <a href="/forgot-password/">Forgot password?</a> : null}</div><div className="auth-password"><input id={`${id}-password`} data-field="password" type={showPassword ? "text" : "password"} autoComplete={mode === "signup" ? "new-password" : "current-password"} value={fields.password} onChange={event => update("password", event.target.value)} placeholder={mode === "signup" ? "Make it memorable. Make it yours." : "Your password"} maxLength={128} disabled={!hydrated || busy} required aria-invalid={Boolean(errors.password)} aria-describedby={[mode === "signup" ? `${id}-password-hint` : "", errors.password ? `${id}-password-error` : ""].filter(Boolean).join(" ") || undefined} /><button type="button" className="auth-password-toggle" aria-label={showPassword ? "Hide password" : "Show password"} aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)} disabled={!hydrated || busy}>{showPassword ? <EyeOff size={20} /> : <Eye size={20} />}</button></div>{mode === "signup" ? <p className="auth-field-hint" id={`${id}-password-hint`}>{liveAccounts ? "Use 12–128 characters. A longer phrase works well." : "Use an example password of 12–128 characters for this preview."}</p> : null}{errors.password ? <p className="auth-field-error" id={`${id}-password-error`}>{errors.password}</p> : null}</div> : null}
          <button type="submit" className="button button-dark auth-submit" disabled={!hydrated || busy}>{busy ? "Just a moment…" : mode === "signup" ? liveAccounts ? "Create account" : "Preview onboarding" : mode === "login" ? liveAccounts ? "Log in" : "Check login form" : "Check recovery availability"}</button>
          {status ? <p role="status" className="auth-review-status"><Info size={19} />{status}</p> : null}
          </>}
        </form>
        <p className="auth-alternative">{mode === "signup" ? <>Already finding your rhythm? <a href="/login/">Log in</a></> : mode === "login" ? <>Your first day here? <a href="/signup/">Start with Nudge</a></> : <a href="/login/">Back to login</a>}</p>
        <p className="auth-privacy"><LockKeyhole size={15} />Your goals start private. Sharing is always your choice.</p>
      </section>
      <aside className="auth-story" aria-labelledby="auth-story-title"><span className="auth-story-mark"><Sprout size={26} /></span><p className="auth-story-kicker">A SMALL START. A DIFFERENT STORY.</p><h2 id="auth-story-title">Meet the you{" "}<br />who keeps{" "}<br /><span>showing up.</span></h2><p>You don’t need a perfect plan. Just a starting point, a little accountability, and a reason to come back tomorrow.</p><div className="auth-lanes"><span><Code2 size={17} />Coding</span><span><Dumbbell size={17} />Gym</span><span><BookOpen size={17} />Learning</span></div><div className="auth-example"><span>YOUR FIRST FEW MINUTES</span><h3>Less setup.{" "}<br />More possibility.</h3><p>Choose what you’re working on. Tell us a little about you. Start with one goal that matters.</p><div><Users size={18} /><span>Your people can join you later.</span></div></div><p className="auth-story-bottom">Less someday. More day one.</p></aside>
    </main><AccountFooter />
  </div>;
}
