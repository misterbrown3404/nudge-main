"use client";

import { useEffect, useState } from "react";
import { Bell, BellOff } from "lucide-react";
import { accountRequest, liveAccounts } from "@/lib/account";

type PushConfig = { enabled: boolean; publicKey: string };

function applicationKey(value: string) {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const decoded = atob(value.replace(/-/g, "+").replace(/_/g, "/") + padding);
  return Uint8Array.from(decoded, character => character.charCodeAt(0));
}

export function PushReminderSettings() {
  const [config, setConfig] = useState<PushConfig | null>(null);
  const [subscription, setSubscription] = useState<PushSubscription | null>(null);
  const [supported, setSupported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!liveAccounts) return;
    let active = true;
    const load = async () => {
      const available = typeof window !== "undefined" && "serviceWorker" in navigator
        && "PushManager" in window && "Notification" in window;
      if (active) setSupported(available);
      const response = await accountRequest<PushConfig>("/api/notifications/push/");
      if (!active) return;
      setConfig(response);
      if (!available || !response.enabled) return;
      const registration = await navigator.serviceWorker.getRegistration("/");
      const existing = await registration?.pushManager.getSubscription();
      if (!active || !existing) return;
      const status = await accountRequest<{ enabled: boolean }>("/api/notifications/push-subscriptions/status/", {
        method: "POST", body: JSON.stringify({ endpoint: existing.endpoint }),
      });
      if (active && status.enabled) setSubscription(existing);
    };
    load().catch(failure => {
      if (active) setError(failure instanceof Error ? failure.message : "Couldn’t load push reminder settings.");
    });
    return () => { active = false; };
  }, []);

  async function enable() {
    if (!config?.enabled) return;
    setBusy(true); setError(""); setMessage("");
    try {
      if (!supported) throw new Error("This browser does not support push notifications. Try installing Nudge and opening it from your home screen.");
      const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (permission !== "granted") throw new Error(permission === "denied" ? "Notifications are blocked in this browser’s settings." : "Allow notifications to enable reviewer reminders.");
      const registration = await navigator.serviceWorker.ready;
      const next = await registration.pushManager.getSubscription() || await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: applicationKey(config.publicKey),
      });
      await accountRequest("/api/notifications/push-subscriptions/", { method: "POST", body: JSON.stringify({ subscription: next.toJSON() }) });
      setSubscription(next);
      setMessage("Reviewer reminders are enabled on this device.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t enable reviewer reminders.");
    } finally { setBusy(false); }
  }

  async function disable() {
    if (!subscription) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await accountRequest("/api/notifications/push-subscriptions/", { method: "DELETE", body: JSON.stringify({ endpoint: subscription.endpoint }) });
      await subscription.unsubscribe();
      setSubscription(null);
      setMessage("Reviewer reminders are disabled on this device.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t disable reviewer reminders.");
    } finally { setBusy(false); }
  }

  async function sendTest() {
    if (!subscription) return;
    setBusy(true); setError(""); setMessage("");
    try {
      await accountRequest("/api/notifications/push-test/", {
        method: "POST", body: JSON.stringify({ endpoint: subscription.endpoint }),
      });
      setMessage("Test notification sent. Check this device’s notification center.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t send a test notification.");
    } finally { setBusy(false); }
  }

  return <section className="push-reminder-settings" aria-labelledby="push-reminder-heading">
    <div><p className="auth-kicker">DEVICE SETTINGS</p><h3 id="push-reminder-heading">Reviewer reminders</h3>
      <p>Get a private push notification when a review is still waiting after 24 hours. Nudge sends no goal title, evidence, or check-in note in the notification.</p>
      {!supported ? <p className="auth-field-hint">Push notifications are unavailable in this browser. On iPhone or iPad, install Nudge to the home screen first.</p> : null}
      {config && !config.enabled ? <p className="auth-field-hint">Push reminders are not configured on this server yet.</p> : null}
      {error ? <p role="alert" className="auth-field-error">{error}</p> : null}
      {message ? <p role="status" className="push-reminder-status">{message}</p> : null}
    </div>
    {subscription ? <div className="push-reminder-actions">
      <button className="button button-dark" type="button" onClick={() => void sendTest()} disabled={busy}><Bell size={17} />{busy ? "Sending…" : "Send test notification"}</button>
      <button className="button onboarding-back" type="button" onClick={() => void disable()} disabled={busy}><BellOff size={17} />{busy ? "Updating…" : "Disable on this device"}</button>
    </div>
      : <button className="button button-dark" type="button" onClick={() => void enable()} disabled={busy || !config?.enabled || !supported}><Bell size={17} />{busy ? "Enabling…" : "Enable on this device"}</button>}
  </section>;
}
