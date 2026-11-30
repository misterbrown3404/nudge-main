"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { BookOpen, Check, Code2, Dumbbell, ImagePlus, LockKeyhole, Sparkles, UserRound, X } from "lucide-react";
import { AccountFooter, AccountHeader } from "./auth-screen";
import { accountRequest, goalCategories, liveAccounts, type AccountUser } from "@/lib/account";

const subscribe = () => () => {};

export function Onboarding() {
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const [step, setStep] = useState(0);
  const [ready, setReady] = useState(!liveAccounts);
  const [interests, setInterests] = useState<string[]>([]);
  const [goalTitle, setGoalTitle] = useState("");
  const [firstAction, setFirstAction] = useState("");
  const [accountId, setAccountId] = useState("");
  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [timezone, setTimezone] = useState("Africa/Lagos");
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoUrl, setPhotoUrl] = useState("");
  const [existingPhoto, setExistingPhoto] = useState(false);
  const [removeExistingPhoto, setRemoveExistingPhoto] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const previousView = useRef({ step: 0, complete: false });
  useEffect(() => {
    setTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Lagos");
    if (!liveAccounts) return;
    let active = true;
    accountRequest<{ user: AccountUser }>("/api/auth/me").then(({ user }) => {
      if (!active) return;
      setAccountId(user.id);
      setName(user.name); setBio(user.bio); setInterests(user.interests); setGoalTitle(user.goalTitle); setTimezone(user.timezone); setExistingPhoto(user.hasAvatar); setReady(true);
    }).catch(() => { if (active) setError("Sign in to save your profile and goals."); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!photo) { setPhotoUrl(""); return; }
    const url = URL.createObjectURL(photo); setPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  useEffect(() => {
    if (previousView.current.step !== step || previousView.current.complete !== complete) heading.current?.focus();
    previousView.current = { step, complete };
  }, [step, complete]);
  function changeStep(value: number) { setError(""); setStep(value); }
  function next() {
    if (!interests.length) { setError("Choose at least one goal category to start."); return; }
    if (goalTitle.trim().length < 3) { setError("Give your first goal a name with at least 3 characters."); return; }
    changeStep(1);
  }
  function choosePhoto(file?: File) {
    setError(""); if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) { setError("Choose a JPEG, PNG, or WebP photo under 2 MB."); if (fileInput.current) fileInput.current.value = ""; return; }
    setRemoveExistingPhoto(false);
    setPhoto(file);
  }
  async function finish() {
    if (!name.trim()) { setError("Tell us what to call you."); return; }
    if (!liveAccounts) { setComplete(true); return; }
    setBusy(true); setError("");
    try {
      if (photo) await accountRequest("/api/profile/avatar", { method: "PUT", headers: { "Content-Type": photo.type }, body: photo });
      else if (removeExistingPhoto) await accountRequest("/api/profile/avatar", { method: "DELETE" });
      await accountRequest("/api/profile", { method: "PUT", body: JSON.stringify({ name, bio, interests, goalTitle, timezone }) });
      if (firstAction.trim()) {
        try {
          sessionStorage.setItem("nudge.first-action.v1:" + accountId, JSON.stringify({
            title: goalTitle, category: interests[0], action: firstAction.trim(),
          }));
        } catch {
          setError("Your profile was saved. This tab couldn’t keep your first action. Copy it before continuing.");
          setBusy(false);
          return;
        }
      }
      window.location.assign("/today/?onboarding=1");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Couldn’t save. Your draft is still here; try again."); setBusy(false); }
  }
  const icons = [Code2, Dumbbell, BookOpen];
  return <div className="auth-page onboarding-page"><a className="skip-link" href="#onboarding-main">Skip to onboarding</a><AccountHeader />
    <main className="onboarding-layout" id="onboarding-main">
      <aside className="onboarding-rail"><p className="auth-kicker">MAKE ROOM FOR YOUR NEXT CHAPTER.</p><h2>A little more{" "}<br /><span>like you.</span></h2><p>Different goals. Different starting points. Your own way forward.</p><ol className="onboarding-steps" aria-label="Setup progress"><li className="is-done"><span><Check size={18} /></span><div><strong>Make a start</strong><p>{liveAccounts ? "Your account is ready." : "Account design preview."}</p></div></li><li aria-current={!complete && step === 0 ? "step" : undefined} className={step > 0 || complete ? "is-done" : ""}><span>{step > 0 || complete ? <Check size={18} /> : "2"}</span><div><strong>Choose your goals</strong><p>What are you showing up for?</p></div></li><li aria-current={!complete && step === 1 ? "step" : undefined} className={complete ? "is-done" : ""}><span>{complete ? <Check size={18} /> : "3"}</span><div><strong>Make it yours</strong><p>A name. A little about you.</p></div></li></ol><div className="onboarding-quote"><Sparkles size={23} /><p>“You don’t have to change everything.{" "}<br />Just start with one thing.”</p><span>YOUR DAY ONE ENERGY</span></div></aside>
      <section className="onboarding-content" aria-labelledby="onboarding-title">
        {!liveAccounts ? <p className="onboarding-preview">Design preview · Your choices stay on this page and aren’t saved.</p> : null}
        {complete ? <div className="onboarding-complete"><span className="onboarding-celebrate"><Check size={32} /></span><p className="auth-kicker">THAT’S YOUR STARTING POINT.</p><h1 id="onboarding-title" ref={heading} tabIndex={-1}>This looks like{" "}<br />your day one.</h1><p className="auth-intro">{name}, here’s the beginning you just put into words.</p><div className="onboarding-summary"><span>YOUR FIRST GOAL IDEA</span><h2>{goalTitle}</h2>{firstAction.trim() ? <p><strong>Your first session</strong><br />{firstAction}</p> : null}<p>{interests.map(value => goalCategories.find(category => category.id === value)?.name).join(" · ")}</p>{bio ? <p>{bio}</p> : null}</div><p className="auth-field-hint">Preview complete. No account or goal has been saved. In the local app, your profile is saved and this becomes the starting point for a scheduled goal.</p><button className="button button-dark" onClick={() => { setComplete(false); changeStep(0); }}>Edit my choices</button></div> : <>
          <p className="auth-kicker">{step === 0 ? "YOUR GOALS · STEP 2 OF 3" : "YOUR PROFILE · STEP 3 OF 3"}</p><h1 id="onboarding-title" ref={heading} tabIndex={-1}>{step === 0 ? <>What do you want{" "}<br />to show up for?</> : <>Put a little you{" "}<br />in your profile.</>}</h1><p className="auth-intro">{step === 0 ? "Pick your lanes. You can choose more than one, and change direction later." : "A familiar face and a few words go a long way. Keep it simple. Keep it you."}</p>
          {error ? <p className="auth-error-summary" role="alert">{error}{!ready ? <> <a href="/login/">Go to login</a></> : null}</p> : null}
          {!ready && !error ? <p role="status">Loading your profile…</p> : null}
          <form noValidate onSubmit={event => { event.preventDefault(); if (step === 0) next(); else void finish(); }} aria-busy={busy}>
            <fieldset disabled={!hydrated || !ready || busy} className="onboarding-fields">
              {step === 0 ? <><fieldset className="goal-picker"><legend>Choose your goal categories</legend>{goalCategories.map((category, index) => { const Icon = icons[index]; return <label key={category.id} className={`goal-choice goal-choice-${category.id}${interests.includes(category.id) ? " is-selected" : ""}`}><input type="checkbox" checked={interests.includes(category.id)} onChange={event => { setInterests(previous => event.target.checked ? [...previous, category.id] : previous.filter(value => value !== category.id)); setError(""); }} /><span className="goal-choice-icon"><Icon size={25} /></span><span><strong>{category.name}</strong><small>{category.detail}</small></span><span className="goal-choice-check" aria-hidden="true">{interests.includes(category.id) ? <Check size={16} /> : null}</span></label>; })}</fieldset><div className="auth-field"><label htmlFor="first-goal">What’s one thing you’d love to achieve?</label><input id="first-goal" value={goalTitle} maxLength={180} onChange={event => { setGoalTitle(event.target.value); setError(""); }} placeholder="Something you’ve been meaning to start" required /><p className="auth-field-hint">A starting idea is enough. We’ll work out the schedule and proof later.</p>{interests.length ? <div className="goal-suggestions" role="group" aria-label="Goal ideas">{goalCategories.filter(category => interests.includes(category.id)).map(category => <button key={category.id} type="button" onClick={() => setGoalTitle(category.example)}>{category.example}</button>)}</div> : null}</div><div className="auth-field"><label htmlFor="first-action">What could you finish in your first session? <span className="optional-label">(optional)</span></label><textarea id="first-action" value={firstAction} maxLength={280} rows={3} onChange={event => setFirstAction(event.target.value)} aria-describedby="first-action-hint" /><p id="first-action-hint" className="auth-field-hint">Keep it small enough to start today. Try adding one project to your portfolio, completing a short workout, or solving one practice problem. You can begin while a friend considers your invitation.</p></div><p className="auth-privacy"><LockKeyhole size={16} />Private by default. Nothing is posted or shared.</p><button className="button button-dark auth-submit" type="submit">Continue</button></> : <><div className="profile-photo-row"><div className="profile-photo">{photoUrl || existingPhoto ? <img src={photoUrl || "/api/profile/avatar"} alt="Your profile preview" onError={() => { setPhoto(null); setExistingPhoto(false); setError("That image couldn’t be previewed. Try a different photo."); }} /> : <UserRound size={36} />}</div><div><label className="photo-upload" htmlFor="profile-photo"><ImagePlus size={18} />{photo || existingPhoto ? "Change photo" : "Add a photo"}<input ref={fileInput} id="profile-photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => choosePhoto(event.target.files?.[0])} /></label><p className="auth-field-hint">Optional · JPEG, PNG, WebP · up to 2 MB</p>{photo || existingPhoto ? <button className="photo-remove" type="button" onClick={() => { if (photo) setPhoto(null); else { setExistingPhoto(false); setRemoveExistingPhoto(true); } if (fileInput.current) fileInput.current.value = ""; }}><X size={15} />Remove photo</button> : null}</div></div><div className="auth-field"><label htmlFor="profile-name">What should we call you?</label><input id="profile-name" value={name} onChange={event => { setName(event.target.value); setError(""); }} placeholder="Your name" autoComplete="given-name" maxLength={80} required /></div><div className="auth-field"><label htmlFor="profile-bio">A little about you <span className="optional-label">(optional)</span></label><textarea id="profile-bio" value={bio} maxLength={280} rows={4} onChange={event => setBio(event.target.value)} placeholder="What you’re into, what you’re working towards, or what keeps you going…" aria-describedby="bio-hint" /><p className="auth-field-hint" id="bio-hint">{bio.length}/280 characters. You can edit this later.</p></div><div className="auth-field"><label htmlFor="profile-timezone">Your timezone</label><select id="profile-timezone" value={timezone} onChange={event => setTimezone(event.target.value)}>{Array.from(new Set([timezone, "Africa/Lagos", "Africa/Accra", "Africa/Nairobi", "Europe/London", "America/New_York", "America/Los_Angeles", "Asia/Kolkata", "Asia/Dubai", "Australia/Sydney", "UTC"])).map(value => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}</select><p className="auth-field-hint">So your future check-ins follow your day.</p></div><div className="profile-goal-recap"><Check size={19} /><div><strong>Your starting point</strong><p>{goalTitle}</p>{firstAction.trim() ? <p>{firstAction}</p> : null}</div></div><div className="onboarding-actions"><button type="button" className="button onboarding-back" onClick={() => changeStep(0)}>Back</button><button type="submit" className="button button-dark">{busy ? "Saving your profile…" : liveAccounts ? "Save and start my day one" : "Preview my day one"}</button></div><p className="auth-privacy"><LockKeyhole size={16} />Your bio and photo stay private. Public sharing comes later, with your say.</p></>}
            </fieldset>
          </form></>}
      </section>
    </main><AccountFooter /></div>;
}
