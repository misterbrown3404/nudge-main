"use client";

import { useEffect, useRef, useState } from "react";
import { Eye, ImagePlus, UserRound, X } from "lucide-react";
import { AppShell } from "@/components/app-shell";
import { accountRequest, type AccountUser } from "@/lib/account";

const timezones = ["Africa/Lagos", "Africa/Accra", "Africa/Nairobi", "Europe/London", "America/New_York", "America/Los_Angeles", "Asia/Kolkata", "Asia/Dubai", "Australia/Sydney", "UTC"];

export function ProfileSettings() {
  const [user, setUser] = useState<AccountUser | null>(null);
  const [name, setName] = useState("");
  const [bio, setBio] = useState("");
  const [timezone, setTimezone] = useState("Africa/Lagos");
  const [photo, setPhoto] = useState<File | null>(null);
  const [photoUrl, setPhotoUrl] = useState("");
  const [removePhoto, setRemovePhoto] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    accountRequest<{ user: AccountUser }>("/api/auth/me").then(({ user: current }) => {
      if (!active) return;
      setUser(current);
      setName(current.name);
      setBio(current.bio || "");
      setTimezone(current.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone || "Africa/Lagos");
    }).catch(failure => {
      if (active) setError(failure instanceof Error ? failure.message : "Sign in to view your profile.");
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!photo) { setPhotoUrl(""); return; }
    const url = URL.createObjectURL(photo);
    setPhotoUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  function choosePhoto(file?: File) {
    setError(""); setStatus("");
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) {
      setError("Choose a JPEG, PNG, or WebP photo under 2 MB.");
      if (fileInput.current) fileInput.current.value = "";
      return;
    }
    setRemovePhoto(false);
    setPhoto(file);
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    if (!name.trim()) { setError("Enter a display name."); return; }
    setBusy(true); setError(""); setStatus("");
    try {
      if (photo) await accountRequest("/api/profile/avatar", { method: "PUT", headers: { "Content-Type": photo.type }, body: photo });
      else if (removePhoto) await accountRequest("/api/profile/avatar", { method: "DELETE" });
      await accountRequest("/api/profile", { method: "PATCH", body: JSON.stringify({ name, bio, timezone }) });
      setUser(current => current ? { ...current, name: name.trim(), bio: bio.trim(), timezone, hasAvatar: photo ? true : removePhoto ? false : current.hasAvatar } : current);
      setPhoto(null); setRemovePhoto(false);
      if (fileInput.current) fileInput.current.value = "";
      setStatus("Your profile has been saved.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t save your profile. Your changes are still here; try again.");
    } finally { setBusy(false); }
  }

  async function logout() {
    await accountRequest("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    window.location.assign("/login/");
  }

  if (loading) return <main className="profile-loading" role="status">Loading your profile…</main>;
  if (!user) return <main className="profile-loading"><h1>Sign in to view your profile</h1><p role="alert">{error}</p><a className="button button-dark" href="/login/">Go to login</a></main>;

  const shownPhoto = photoUrl || (user.hasAvatar && !removePhoto ? "/api/profile/avatar/" : "");
  return <AppShell user={user} onLogout={() => void logout()}>
    <section className="profile-settings-page" aria-labelledby="profile-settings-title">
      <header className="profile-settings-heading"><div><p className="auth-kicker">YOUR ACCOUNT</p><h1 id="profile-settings-title">Your profile</h1><p>Update how you appear in Nudge. Your photo stays private; your display name is shown publicly only with progress you choose to share.</p></div><a className="button onboarding-back" href="/dashboard/">Back to Today</a></header>
      <a className="profile-visibility-link" href="/settings/visibility/"><Eye size={18} /><span><strong>Sharing and visibility</strong><small>Review shared milestones, public posts, and blocked members.</small></span><span aria-hidden="true">→</span></a>
      <form className="profile-settings-card" onSubmit={event => void save(event)} aria-busy={busy}>
        <div className="profile-photo-row"><div className="profile-photo">{shownPhoto ? <img src={shownPhoto} alt="Profile photo preview" /> : <UserRound size={34} />}</div><div><span className="auth-label">Profile photo <span className="optional-label">(optional)</span></span><label className="photo-upload" htmlFor="profile-settings-photo"><ImagePlus size={18} />{photo || (user.hasAvatar && !removePhoto) ? "Change photo" : "Add a photo"}<input ref={fileInput} id="profile-settings-photo" type="file" accept="image/jpeg,image/png,image/webp" onChange={event => choosePhoto(event.target.files?.[0])} disabled={busy} /></label><p className="auth-field-hint">JPEG, PNG, WebP · up to 2 MB</p>{photo || (user.hasAvatar && !removePhoto) ? <button className="photo-remove" type="button" onClick={() => { if (photo) setPhoto(null); else setRemovePhoto(true); if (fileInput.current) fileInput.current.value = ""; }} disabled={busy}><X size={15} />Remove photo</button> : null}{removePhoto && user.hasAvatar ? <button className="photo-remove" type="button" onClick={() => setRemovePhoto(false)} disabled={busy}>Keep current photo</button> : null}</div></div>
        <div className="auth-field"><label htmlFor="profile-settings-name">Display name</label><input id="profile-settings-name" value={name} onChange={event => { setName(event.target.value); setError(""); }} maxLength={80} autoComplete="nickname" required /><p className="auth-field-hint">This is the name shown on milestones you choose to share.</p></div>
        <div className="auth-field"><label htmlFor="profile-settings-email">Email address</label><input id="profile-settings-email" type="email" value={user.email} readOnly /><p className="auth-field-hint">Contact support to change your account email.</p></div>
        <div className="auth-field"><label htmlFor="profile-settings-bio">Bio <span className="optional-label">(optional)</span></label><textarea id="profile-settings-bio" value={bio} maxLength={280} rows={4} onChange={event => { setBio(event.target.value); setError(""); }} /><p className="auth-field-hint">{bio.length}/280 characters. Your bio is private.</p></div>
        <div className="auth-field"><label htmlFor="profile-settings-timezone">Timezone</label><select id="profile-settings-timezone" value={timezone} onChange={event => { setTimezone(event.target.value); setError(""); }}>{Array.from(new Set([timezone, ...timezones])).map(value => <option key={value} value={value}>{value.replaceAll("_", " ")}</option>)}</select><p className="auth-field-hint">Used for your goal schedules and check-in dates.</p></div>
        {error ? <p className="auth-field-error" role="alert">{error}</p> : null}
        {status ? <p className="profile-save-status" role="status">{status}</p> : null}
        <button className="button button-dark profile-save-button" type="submit" disabled={busy}>{busy ? "Saving…" : "Save profile"}</button>
      </form>
    </section>
  </AppShell>;
}
