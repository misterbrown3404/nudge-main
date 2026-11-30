"use client";
import { useEffect, useRef, useState } from "react";
import { AccountFooter, AccountHeader } from "./auth-screen";
import { accountRequest, liveAccounts, type AccountUser, type GoalSummary, type GoalDetail, type GoalLeaderboard, type CheckIn, type CheckInSubmission, type GoalSchedule, type TodayScheduleState } from "@/lib/account";
import { PushReminderSettings } from "@/components/push-reminder-settings";
import { Check, Clock3, Plus, Send, UserRoundCheck, X } from "lucide-react";
import { AppShell } from "./app-shell";
import { GithubActivitySync } from "./github-activity-sync";

const checkInDraftPrefix = "nudge.check-in-draft.v1:";
const goalDraftKey = "nudge.goal-draft.v1";
const escapeXml = (value: string) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
const scheduleWeekdays = [
  { value: 1, short: "Mon", full: "Monday" },
  { value: 2, short: "Tue", full: "Tuesday" },
  { value: 3, short: "Wed", full: "Wednesday" },
  { value: 4, short: "Thu", full: "Thursday" },
  { value: 5, short: "Fri", full: "Friday" },
  { value: 6, short: "Sat", full: "Saturday" },
  { value: 0, short: "Sun", full: "Sunday" },
];

function localCalendarDate(timezone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function formatScheduleDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" })
    .format(new Date(Date.UTC(year, month - 1, day, 12)));
}

function ScheduleFields({
  idPrefix,
  weekdays,
  dueTime,
  timezone,
  startDate,
  endDate,
  today,
  error,
  focusRef,
  onWeekdayChange,
  onDueTimeChange,
  onStartDateChange,
  onEndDateChange,
}: {
  idPrefix: string;
  weekdays: number[];
  dueTime: string;
  timezone: string;
  startDate: string;
  endDate: string;
  today: string;
  error: string;
  focusRef: { current: HTMLFieldSetElement | null };
  onWeekdayChange: (day: number) => void;
  onDueTimeChange: (time: string) => void;
  onStartDateChange: (date: string) => void;
  onEndDateChange: (date: string) => void;
}) {
  const errorId = `${idPrefix}-schedule-error`;
  return <>
    <fieldset ref={focusRef} tabIndex={-1} className="goal-schedule-fields" aria-describedby={error ? errorId : undefined}>
      <legend>Weekly check-in days <span>Choose at least one</span></legend>
      <div className="goal-schedule-days">{scheduleWeekdays.map(day => <label key={day.value}>
        <input type="checkbox" checked={weekdays.includes(day.value)} aria-label={day.full} onChange={() => onWeekdayChange(day.value)} />
        <span aria-hidden="true">{day.short}</span>
      </label>)}</div>
    </fieldset>
    {error ? <p className="auth-field-error goal-schedule-error" id={errorId} role="alert">{error}</p> : null}
    <div className="goal-schedule-dates">
      <div className="auth-field">
        <label htmlFor={`${idPrefix}-start-date`}>Schedule start date</label>
        <input id={`${idPrefix}-start-date`} type="date" value={startDate} min={today} onChange={event => onStartDateChange(event.target.value)} required aria-describedby={`${idPrefix}-schedule-date-hint`} />
      </div>
      <div className="auth-field">
        <label htmlFor={`${idPrefix}-end-date`}>Schedule end date</label>
        <input id={`${idPrefix}-end-date`} type="date" value={endDate} min={startDate || today} onChange={event => onEndDateChange(event.target.value)} required aria-describedby={`${idPrefix}-schedule-date-hint`} />
      </div>
    </div>
    <p className="auth-field-hint goal-schedule-date-hint" id={`${idPrefix}-schedule-date-hint`}>
      Dates are inclusive. The weekly schedule ends on this date; the goal stays open until you complete it.
    </p>
    <div className="auth-field">
      <label htmlFor={`${idPrefix}-due-time`}>Planned check-in time</label>
      <input id={`${idPrefix}-due-time`} type="time" value={dueTime} onChange={event => onDueTimeChange(event.target.value)} required aria-describedby={`${idPrefix}-schedule-hint`} />
      <p className="auth-field-hint" id={`${idPrefix}-schedule-hint`}>Timezone: {timezone}. You can still submit after this time; no miss or strike is created automatically.</p>
    </div>
  </>;
}

const milestoneExamples = {
  coding: "Build the contact form and send a working demo.",
  gym: "Finish two strength sessions and log the exercises.",
  learning: "Solve three practice problems and explain one solution.",
};

function scheduleStateMessage(schedule: GoalSchedule, today: TodayScheduleState | null) {
  if (!today) return "Your schedule is ready.";
  switch (today.state) {
    case "due_today": return `Scheduled today · aim to check in by ${schedule.dueTime} (${schedule.timezone}).`;
    case "past_due": return `Your planned time (${schedule.dueTime}) has passed. You can still submit; no miss or strike is recorded automatically.`;
    case "not_started": return `Your weekly schedule starts on ${formatScheduleDate(schedule.startDate)}.`;
    case "ended": return `This weekly schedule ended on ${formatScheduleDate(schedule.endDate || schedule.startDate)}. You can still submit, but check-ins after its end date are extra.`;
    case "rest_day": return "Rest day · no check-in is scheduled today.";
    case "paused": return "This goal is paused. No scheduled check-in is due.";
    case "exempt": return "This scheduled occurrence is exempt.";
    case "waiting_review": return "Check-in received · waiting for your reviewer.";
    case "correction_requested": return "Your reviewer requested a correction.";
    case "confirmed": return "Your reviewer confirmed today's check-in.";
    case "extra_waiting_review": return "Extra check-in received outside a scheduled day · waiting for review.";
    case "extra_correction_requested": return "A reviewer requested a correction to your extra check-in.";
    case "extra_confirmed": return "Your extra check-in was confirmed.";
    default: return "Schedule status is unavailable.";
  }
}

function GoalScheduleSummary({ schedule, today }: { schedule: GoalSchedule; today: TodayScheduleState | null }) {
  const localToday = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: schedule.timezone }).format(new Date());
  return <section className="goal-schedule" aria-labelledby="schedule-heading">
    <p className="auth-kicker">WEEKLY SCHEDULE</p>
    <h3 id="schedule-heading">Your check-in days</h3>
    <ul className="goal-schedule-days goal-schedule-summary">{scheduleWeekdays.map(day => {
      const scheduled = schedule.weekdays.includes(day.value);
      return <li key={day.value} className={`${scheduled ? "is-scheduled" : ""}${localToday === day.short ? " is-today" : ""}`} aria-label={`${day.full}${scheduled ? ", scheduled" : ", rest day"}${localToday === day.short ? ", today" : ""}`}>
        <span>{day.short}</span><small>{scheduled ? "Due" : "Rest"}</small>
      </li>;
    })}</ul>
    <p className="goal-schedule-range"><strong>Schedule period</strong> {formatScheduleDate(schedule.startDate)} – {schedule.endDate ? formatScheduleDate(schedule.endDate) : "Ongoing"}</p>
    <p className={`goal-schedule-status is-${today?.state || "unknown"}`} role="status">{scheduleStateMessage(schedule, today)}</p>
    <p className="goal-schedule-note">Schedule timezone: {schedule.timezone}. Dates are inclusive; the goal stays open after this schedule ends. A passed check-in time does not create an automatic miss or strike.</p>
  </section>;
}

function createOperationKey() {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function makeSubmissionForm(note: string, operationKey: string, files: File[], milestoneId: string) {
  const form = new FormData();
  form.set("note", note);
  form.set("operationKey", operationKey);
  if (milestoneId) form.set("milestoneId", milestoneId);
  for (const file of files) form.append("evidence", file, file.name);
  return form;
}

function PrivateEvidenceGallery({ checkInId, submission }: { checkInId: string; submission: CheckInSubmission }) {
  if (!submission.evidenceIds.length) return null;
  return <div className="private-evidence-grid">
    {submission.evidenceIds.map((evidenceId, index) => {
      const source = `/api/check-ins/${encodeURIComponent(checkInId)}/evidence/${encodeURIComponent(evidenceId)}/`;
      return <figure className="private-evidence-item" key={evidenceId}>
        <a href={source} aria-label={`Open private evidence image ${index + 1}, submission ${submission.version}`}>
          <img src={source} alt={`Private check-in evidence ${index + 1}, submission ${submission.version}`} loading="lazy" decoding="async" />
        </a>
        <figcaption>Image {index + 1}</figcaption>
      </figure>;
    })}
  </div>;
}

function SubmissionHistory({ checkIn }: { checkIn: CheckIn }) {
  if (!checkIn.submissions.length) return <p>{checkIn.note}</p>;
  return <>
    <ol className="checkin-submissions" aria-label="Submission and review history">
      {checkIn.submissions.map(submission => <li key={submission.version}>
        <div className="submission-heading">
          <strong>Submission {submission.version}</strong>
          <time dateTime={submission.submitted_at}>{new Date(submission.submitted_at).toLocaleString()}</time>
        </div>
        <p>{submission.note}</p>
        <PrivateEvidenceGallery checkInId={checkIn.id} submission={submission} />
        {submission.reviews.map((review, index) => <p className={`submission-review${review.decision === "correction_requested" ? " is-correction" : ""}`} key={`${submission.version}-${index}`}>
          <strong>{review.decision === "confirmed" ? "Friend confirmed" : "Correction requested"}</strong>
          {" · "}{review.reviewer_name}
          {review.reason ? `: ${review.reason}` : ""}
        </p>)}
      </li>)}
    </ol>
    {checkIn.disputes.map(dispute => <p className={`dispute-history${dispute.status === "open" ? " is-open" : ""}`} key={dispute.id}>
      <strong>{dispute.status === "open" ? "Dispute open" : "Dispute resolved"}</strong>
      {" · "}{dispute.opened_by_name}: {dispute.reason}
      {dispute.status === "open" && dispute.escalated_at ? " · Escalated to a backup reviewer after 72 hours." : ""}
      {dispute.status === "resolved" ? ` · ${dispute.resolved_by_name || "Reviewer"} resolved as ${dispute.resolution === "confirmed" ? "confirmed" : "correction requested"}: ${dispute.resolution_reason || ""}` : ""}
    </p>)}
  </>;
}

export function AccountHome() {
  const [user, setUser] = useState<AccountUser | null>(null);
  const [error, setError] = useState("");
  const [goals, setGoals] = useState<GoalSummary[]>([]);
  const [selected, setSelected] = useState<GoalDetail | null>(null);
  const [reviewInbox, setReviewInbox] = useState<CheckIn[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [creating, setCreating] = useState(false);
  const [goalTitle, setGoalTitle] = useState("");
  const [goalCategory, setGoalCategory] = useState<"coding" | "gym" | "learning">("coding");
  const [goalDescription, setGoalDescription] = useState("");
  const [planGenerating, setPlanGenerating] = useState(false);
  const [planError, setPlanError] = useState("");
  const [planMilestones, setPlanMilestones] = useState<string[]>([]);
  const [usePlanMilestones, setUsePlanMilestones] = useState(false);
  const [verificationMethod, setVerificationMethod] = useState<"friend_review" | "github_activity">("friend_review");
  const [githubRepositoryId, setGithubRepositoryId] = useState("");
  const [githubState, setGithubState] = useState<{
    available: boolean;
    loading: boolean;
    connection: { status: string; login?: string } | null;
    repositories: Array<{ id: string; fullName: string; private: boolean }>;
    error: string;
  }>({ available: false, loading: true, connection: null, repositories: [], error: "" });
  const [selectedWeekdays, setSelectedWeekdays] = useState<number[]>([]);
  const [scheduleDueTime, setScheduleDueTime] = useState("20:00");
  const [scheduleStartDate, setScheduleStartDate] = useState("");
  const [scheduleEndDate, setScheduleEndDate] = useState("");
  const [scheduleError, setScheduleError] = useState("");
  const [scheduleEditing, setScheduleEditing] = useState(false);
  const newScheduleFocusRef = useRef<HTMLFieldSetElement | null>(null);
  const existingScheduleFocusRef = useRef<HTMLFieldSetElement | null>(null);
  const evidenceFocusRef = useRef<HTMLTextAreaElement | null>(null);
  const goalDraftRestoredRef = useRef(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"reviewer" | "participant">("reviewer");
  const [invitationLinkRole, setInvitationLinkRole] = useState<"reviewer" | "participant">("reviewer");
  const [leaderboardBusy, setLeaderboardBusy] = useState(false);
  const [leaderboardStatus, setLeaderboardStatus] = useState("");
  const [goalLeaderboard, setGoalLeaderboard] = useState<GoalLeaderboard | null>(null);
  const [goalLeaderboardLoading, setGoalLeaderboardLoading] = useState(false);
  const [goalLeaderboardError, setGoalLeaderboardError] = useState("");
  const [goalLeaderboardReload, setGoalLeaderboardReload] = useState(0);
  const [milestoneTitle, setMilestoneTitle] = useState("");
  const [milestoneError, setMilestoneError] = useState("");
  const [editingMilestoneId, setEditingMilestoneId] = useState<string | null>(null);
  const [editingMilestoneTitle, setEditingMilestoneTitle] = useState("");
  const [shareMilestoneId, setShareMilestoneId] = useState<string | null>(null);
  const [shareStatus, setShareStatus] = useState("");
  const [shareUrl, setShareUrl] = useState("");
  const [shareExists, setShareExists] = useState(false);
  const [shareFeedPublished, setShareFeedPublished] = useState(false);
  const [shareFeedBusy, setShareFeedBusy] = useState(false);
  const [shareSettingsLoading, setShareSettingsLoading] = useState(false);
  const [selectedMilestoneId, setSelectedMilestoneId] = useState("");
  const [evidence, setEvidence] = useState("");
  const [evidenceFiles, setEvidenceFiles] = useState<File[]>([]);
  const [evidencePreviewUrls, setEvidencePreviewUrls] = useState<string[]>([]);
  const [fileError, setFileError] = useState("");
  const [correctionTargetId, setCorrectionTargetId] = useState<string | null>(null);
  const [reviewReasons, setReviewReasons] = useState<Record<string, string>>({});
  const [disputeReasons, setDisputeReasons] = useState<Record<string, string>>({});
  const [disputeResolutionReasons, setDisputeResolutionReasons] = useState<Record<string, string>>({});
  const [reviewErrors, setReviewErrors] = useState<Record<string, string>>({});
  const [reviewerReplacementIds, setReviewerReplacementIds] = useState<Record<string, string>>({});
  const [invitationLink, setInvitationLink] = useState("");
  const [operationKey, setOperationKey] = useState("");
  const [draftStatus, setDraftStatus] = useState("");
  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(goalDraftKey);
      if (!saved) return;
      const draft: unknown = JSON.parse(saved);
      if (!draft || typeof draft !== "object") {
        sessionStorage.removeItem(goalDraftKey);
        return;
      }
      const value = draft as Record<string, unknown>;
      const validWeekdays = Array.isArray(value.weekdays)
        && value.weekdays.length <= 7
        && value.weekdays.every(day => Number.isInteger(day) && [0, 1, 2, 3, 4, 5, 6].includes(day))
        && new Set(value.weekdays).size === value.weekdays.length;
      const validDate = (date: unknown) => {
        if (date === "") return true;
        if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
        const timestamp = Date.parse(`${date}T00:00:00Z`);
        return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === date;
      };
      if (typeof value.title !== "string" || value.title.length > 180
        || !["coding", "gym", "learning"].includes(String(value.category))
        || typeof value.description !== "string" || value.description.length > 280
        || !validWeekdays || typeof value.dueTime !== "string" || !/^\d{2}:\d{2}$/.test(value.dueTime)
        || !validDate(value.startDate) || !validDate(value.endDate)
        || !["friend_review", "github_activity"].includes(String(value.verificationMethod))
        || typeof value.githubRepositoryId !== "string") {
        sessionStorage.removeItem(goalDraftKey);
        return;
      }
      goalDraftRestoredRef.current = true;
      setGoalTitle(value.title);
      setGoalCategory(value.category as "coding" | "gym" | "learning");
      setGoalDescription(value.description);
      setSelectedWeekdays(value.weekdays as number[]);
      setScheduleDueTime(value.dueTime);
      setScheduleStartDate(value.startDate as string);
      setScheduleEndDate(value.endDate as string);
      setVerificationMethod(value.verificationMethod as "friend_review" | "github_activity");
      setGithubRepositoryId(value.githubRepositoryId);
      setCreating(true);
      sessionStorage.removeItem(goalDraftKey);
      setNotice("Your goal draft was restored after connecting GitHub. Review it before creating the goal.");
    } catch {
      setError("This tab could not restore the goal draft. You can continue with the current form.");
    }
  }, []);
  useEffect(() => {
    if (!liveAccounts) return;
    let active = true;
    accountRequest<{ user: AccountUser }>("/api/auth/me").then(value => {
      if (!active) return;
      if (!value.user.onboardingComplete) window.location.replace("/onboarding/");
      else {
        setUser(value.user);
        if (!goalDraftRestoredRef.current) setGoalTitle(value.user.goalTitle);
        const dashboardUrl = new URL(window.location.href);
        if (dashboardUrl.searchParams.get("createGoal") === "1") {
          setGoalCategory("coding");
          setCreating(true);
          dashboardUrl.searchParams.delete("createGoal");
          window.history.replaceState({}, "", `${dashboardUrl.pathname}${dashboardUrl.search}${dashboardUrl.hash}`);
        }
        if (dashboardUrl.searchParams.get("onboarding") === "1") {
          setCreating(true);
          try {
            const saved = sessionStorage.getItem("nudge.first-action.v1:" + value.user.id);
            const draft = saved ? JSON.parse(saved) : null;
            if (draft && typeof draft.title === "string" && draft.title === value.user.goalTitle
              && typeof draft.action === "string" && draft.action.length <= 280
              && ["coding", "gym", "learning"].includes(draft.category)) {
              setGoalDescription(draft.action);
              setGoalCategory(draft.category);
              setNotice("Your first action is ready. Choose your check-in days to save this goal.");
            }
          } catch {
            setError("Your profile is saved. Enter your first action again to include it in this goal.");
          }
        }
        void refresh(value.user);
      }
    }).catch(() => { if (active) setError("Please log in to see your starting point."); });
    return () => { active = false; };
  }, []);
  useEffect(() => {
    if (!liveAccounts || !user) return;
    let active = true;
    const params = new URLSearchParams(window.location.search);
    const githubCallbackError = params.get("githubError");
    if (params.get("github") === "connected") {
      setNotice("GitHub is connected. Choose a repository for this coding goal.");
      window.history.replaceState({}, "", window.location.pathname);
    } else if (githubCallbackError) {
      setGithubState(current => ({ ...current, error: "GitHub could not be connected. Check the setup and try again." }));
      window.history.replaceState({}, "", window.location.pathname);
    }
    async function loadGithubState() {
      try {
        const [config, status] = await Promise.all([
          accountRequest<{ available: boolean }>("/api/integrations/github/config"),
          accountRequest<{ connection: { status: string; login?: string } | null }>("/api/integrations/github"),
        ]);
        if (!active) return;
        const connection = status.connection;
        let repositories: Array<{ id: string; fullName: string; private: boolean }> = [];
        if (connection?.status === "connected") {
          const result = await accountRequest<{ repositories: Array<{ id: string; fullName: string; private: boolean }> }>("/api/integrations/github/repositories");
          repositories = result.repositories;
        }
        if (active) setGithubState({
          available: config.available,
          loading: false,
          connection,
          repositories,
          error: githubCallbackError ? "GitHub could not be connected. Check the setup and try again." : "",
        });
      } catch (failure) {
        if (active) setGithubState(current => ({
          ...current,
          loading: false,
          error: failure instanceof Error ? failure.message : "GitHub connection status could not be loaded.",
        }));
      }
    }
    void loadGithubState();
    return () => { active = false; };
  }, [user?.id]);
  useEffect(() => {
    if (!liveAccounts || !user || !selected || !shareMilestoneId) return;
    let active = true;
    setShareSettingsLoading(true);
    accountRequest<{ share: { id: string; feedPublished: boolean } | null }>(`/api/goals/${selected.id}/milestones/${shareMilestoneId}/share`)
      .then(result => { if (active) { setShareExists(Boolean(result.share)); setShareFeedPublished(Boolean(result.share?.feedPublished)); } })
      .catch(() => { if (active) setShareStatus("Couldn’t load this milestone’s current public sharing settings."); })
      .finally(() => { if (active) setShareSettingsLoading(false); });
    return () => { active = false; };
  }, [liveAccounts, user?.id, selected?.id, shareMilestoneId]);
  useEffect(() => {
    setEvidenceFiles([]);
    setCorrectionTargetId(null);
    setFileError("");
  }, [selected?.id]);

  useEffect(() => {
    if (!liveAccounts || !selected || !["owner", "participant"].includes(selected.user_role)) {
      setGoalLeaderboard(null);
      setGoalLeaderboardError("");
      setGoalLeaderboardLoading(false);
      return;
    }
    let active = true;
    setGoalLeaderboard(null);
    setGoalLeaderboardError("");
    setGoalLeaderboardLoading(true);
    accountRequest<{ leaderboard: GoalLeaderboard }>(`/api/goals/${selected.id}/leaderboard`)
      .then(result => { if (active) setGoalLeaderboard(result.leaderboard); })
      .catch(failure => { if (active) setGoalLeaderboardError(failure instanceof Error ? failure.message : "Couldn’t load the goal leaderboard."); })
      .finally(() => { if (active) setGoalLeaderboardLoading(false); });
    return () => { active = false; };
  }, [liveAccounts, selected?.id, selected?.user_role, selected?.leaderboardOptIn, goalLeaderboardReload]);

  useEffect(() => {
    const urls = evidenceFiles.map(file => URL.createObjectURL(file));
    setEvidencePreviewUrls(urls);
    return () => urls.forEach(url => URL.revokeObjectURL(url));
  }, [evidenceFiles]);

  useEffect(() => {
    if (!user || !selected) return;
    const key = `${checkInDraftPrefix}${user.id}:${selected.id}`;
    try {
      const saved = sessionStorage.getItem(key);
      if (!saved) {
        setEvidence("");
        setOperationKey("");
        setCorrectionTargetId(null);
        setDraftStatus("");
        return;
      }
      const draft = JSON.parse(saved) as { note?: unknown; operationKey?: unknown; checkInId?: unknown };
      if (typeof draft.note !== "string" || typeof draft.operationKey !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(draft.operationKey)
        || (draft.checkInId !== undefined && typeof draft.checkInId !== "string")) {
        sessionStorage.removeItem(key);
        setEvidence("");
        setOperationKey("");
        setCorrectionTargetId(null);
        return;
      }
      setEvidence(draft.note);
      setOperationKey(draft.operationKey);
      setCorrectionTargetId(typeof draft.checkInId === "string" ? draft.checkInId : null);
      setDraftStatus("Draft restored from this tab. It has not been submitted.");
    } catch {
      setDraftStatus("This tab could not restore its saved draft. Your current form is still available.");
    }
  }, [user?.id, selected?.id]);

  function updateEvidence(note: string, targetId = correctionTargetId) {
    setEvidence(note);
    setCorrectionTargetId(targetId);
    if (!user || !selected) return;
    const key = `${checkInDraftPrefix}${user.id}:${selected.id}`;
    if (!note) {
      try { sessionStorage.removeItem(key); } catch { setDraftStatus("This tab could not clear the saved draft."); }
      setOperationKey("");
      setDraftStatus("");
      return;
    }
    const nextOperationKey = createOperationKey();
    setOperationKey(nextOperationKey);
    try {
      sessionStorage.setItem(key, JSON.stringify({ note, operationKey: nextOperationKey, ...(targetId ? { checkInId: targetId } : {}) }));
      setDraftStatus("Draft saved in this tab only. It has not been submitted.");
    } catch {
      setDraftStatus("Draft remains in this form, but this tab could not save it for recovery.");
    }
  }
  function chooseEvidenceFiles(event: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files || []);
    event.currentTarget.value = "";
    if (files.length > 3) {
      setFileError("Choose no more than three images.");
      return;
    }
    if (files.some(file => file.size > 10 * 1024 * 1024)) {
      setFileError("Each image must be 10 MB or smaller.");
      return;
    }
    if (files.some(file => file.type && !["image/jpeg", "image/png", "image/webp"].includes(file.type))) {
      setFileError("Choose JPEG, PNG, or WebP images.");
      return;
    }
    setFileError("");
    setEvidenceFiles(files);
  }
  function beginCorrection(checkIn: CheckIn) {
    const latest = checkIn.submissions[checkIn.submissions.length - 1];
    setEvidenceFiles([]);
    setFileError("");
    updateEvidence(latest?.note || checkIn.note, checkIn.id);
    window.requestAnimationFrame(() => evidenceFocusRef.current?.focus());
  }
  function cancelCorrection() {
    setCorrectionTargetId(null);
    setEvidence("");
    setOperationKey("");
    setEvidenceFiles([]);
    setFileError("");
    if (user && selected) {
      try { sessionStorage.removeItem(`${checkInDraftPrefix}${user.id}:${selected.id}`); }
      catch { setDraftStatus("This tab could not clear the saved draft."); }
    }
    setDraftStatus("");
  }
  async function refresh(accountUser?: AccountUser) {
    try {
      const [goalData, inboxData] = await Promise.all([
        accountRequest<{ goals: GoalSummary[] }>("/api/goals"),
        accountRequest<{ checkIns: CheckIn[] }>("/api/review-inbox"),
      ]);
      setGoals(goalData.goals);
      setReviewInbox(inboxData.checkIns);
      if (selected) {
        const detail = await accountRequest<{ goal: GoalDetail }>(`/api/goals/${selected.id}`);
        setSelected(detail.goal);
        setGoalLeaderboardReload(version => version + 1);
      } else if (goalData.goals[0]) {
        const detail = await accountRequest<{ goal: GoalDetail }>(`/api/goals/${goalData.goals[0].id}`);
        setSelected(detail.goal);
        setGoalLeaderboardReload(version => version + 1);
      }
      setError("");
      if (accountUser) setUser(accountUser);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Couldn’t load your accountability data.");
    }
  }
  async function logout() { try { await accountRequest("/api/auth/logout", { method: "POST" }); for (let index = sessionStorage.length - 1; index >= 0; index -= 1) { const key = sessionStorage.key(index); if (key?.startsWith(checkInDraftPrefix) || key === goalDraftKey) sessionStorage.removeItem(key); } window.location.assign("/login/"); } catch { setError("Couldn’t log out. Please try again."); } }
  async function connectGithubForGoal() {
    setGithubState(current => ({ ...current, error: "" }));
    try {
      sessionStorage.setItem(goalDraftKey, JSON.stringify({
        title: goalTitle,
        category: goalCategory,
        description: goalDescription,
        weekdays: selectedWeekdays,
        dueTime: scheduleDueTime,
        startDate: scheduleStartDate,
        endDate: scheduleEndDate,
        verificationMethod,
        githubRepositoryId,
      }));
      const result = await accountRequest<{ authorizationUrl: string }>("/api/integrations/github/connect", {
        method: "POST",
        body: JSON.stringify({ returnTo: "/dashboard/?createGoal=1" }),
      });
      window.location.assign(result.authorizationUrl);
    } catch (failure) {
      setGithubState(current => ({
        ...current,
        error: failure instanceof Error ? failure.message : "GitHub could not be connected.",
      }));
    }
  }
  async function createGoal(event: React.FormEvent) {
    event.preventDefault();
    if (verificationMethod === "github_activity" && !githubRepositoryId) {
      setGithubState(current => ({ ...current, error: "Choose a repository before creating this goal." }));
      return;
    }
    if (!selectedWeekdays.length) {
      setScheduleError("Choose at least one weekly check-in day.");
      newScheduleFocusRef.current?.focus();
      return;
    }
    setScheduleError("");
    setBusy(true); setError(""); setNotice("");
    try {
      const timezone = user?.timezone || "Africa/Lagos";
      const startDate = scheduleStartDate || localCalendarDate(timezone);
      const data = await accountRequest<{ goal: GoalDetail }>("/api/goals", {
        method: "POST",
        body: JSON.stringify({
          title: goalTitle,
          category: goalCategory,
          description: goalDescription,
          verificationMethod,
          githubRepositoryId: verificationMethod === "github_activity" ? githubRepositoryId : null,
          milestones: usePlanMilestones ? planMilestones : undefined,
          schedule: { weekdays: selectedWeekdays, dueTime: scheduleDueTime, timezone, startDate, endDate: scheduleEndDate },
        }),
      });
      setSelected(data.goal); setCreating(false); setGoalDescription("");
      setPlanMilestones([]); setUsePlanMilestones(false); setPlanError("");
      let cleanupNotice = "";
      try {
        sessionStorage.removeItem(goalDraftKey);
        sessionStorage.removeItem("nudge.first-action.v1:" + user?.id);
      }
      catch { cleanupNotice = " The goal is created, but this tab could not clear its saved draft."; }
      setVerificationMethod("friend_review");
      setGithubRepositoryId("");
      setScheduleStartDate(""); setScheduleEndDate("");
      setNotice(`Goal and weekly schedule created. Add a friend review assignment next.${cleanupNotice}`);
      await refresh();
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : "Couldn’t create the goal.";
      setError(message);
      if (verificationMethod === "github_activity") setGithubState(current => ({ ...current, error: message }));
    }
    finally { setBusy(false); }
  }
  async function generateGoalPlan() {
    setPlanGenerating(true); setPlanError("");
    try {
      const result = await accountRequest<{ plan: { milestones: string[] } }>("/api/plans/generate", {
        method: "POST",
        body: JSON.stringify({ goal: goalTitle, category: goalCategory, firstAction: goalDescription }),
      });
      setPlanMilestones(result.plan.milestones);
      setUsePlanMilestones(false);
    } catch (failure) {
      setPlanError(failure instanceof Error ? failure.message : "Couldn’t create a plan draft.");
    } finally { setPlanGenerating(false); }
  }
  function beginScheduleEdit() {
    if (!selected?.schedule) return;
    setSelectedWeekdays(selected.schedule.weekdays);
    setScheduleDueTime(selected.schedule.dueTime);
    setScheduleStartDate(localCalendarDate(selected.schedule.timezone));
    setScheduleEndDate(selected.schedule.endDate || "");
    setScheduleError("");
    setScheduleEditing(true);
  }
  async function addGoalSchedule(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) return;
    if (!selectedWeekdays.length) {
      setScheduleError("Choose at least one weekly check-in day.");
      existingScheduleFocusRef.current?.focus();
      return;
    }
    setScheduleError("");
    setBusy(true); setError(""); setNotice("");
    try {
      const timezone = user?.timezone || selected.timezone;
      const startDate = scheduleStartDate || localCalendarDate(timezone);
      await accountRequest(`/api/goals/${selected.id}/schedule`, {
        method: "PUT",
        body: JSON.stringify({ schedule: { weekdays: selectedWeekdays, dueTime: scheduleDueTime, timezone, startDate, endDate: scheduleEndDate } }),
      });
      setScheduleStartDate(""); setScheduleEndDate(""); setScheduleEditing(false);
      setNotice("Schedule version saved. Past occurrences and review history are preserved.");
      await refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Couldn’t save the schedule."); }
    finally { setBusy(false); }
  }
  async function addMilestone(event: React.FormEvent) {
    event.preventDefault();
    if (!selected || selected.user_role !== "owner") return;
    setBusy(true);
    setMilestoneError("");
    try {
      const result = await accountRequest<{ milestone: GoalDetail["milestones"][number] }>(`/api/goals/${selected.id}/milestones`, {
        method: "POST", body: JSON.stringify({ title: milestoneTitle }),
      });
      setSelected({ ...selected, milestones: [...selected.milestones, result.milestone] });
      setMilestoneTitle("");
    } catch (failure) {
      setMilestoneError(failure instanceof Error ? failure.message : "Couldn’t add the milestone. Try again.");
    } finally { setBusy(false); }
  }

  async function updateMilestone(event: React.FormEvent) {
    event.preventDefault();
    if (!selected || !editingMilestoneId) return;
    setBusy(true); setMilestoneError("");
    try {
      const result = await accountRequest<{ title: string }>(`/api/goals/${selected.id}/milestones/${editingMilestoneId}`, { method: "PATCH", body: JSON.stringify({ title: editingMilestoneTitle }) });
      setSelected({ ...selected, milestones: selected.milestones.map(item => item.id === editingMilestoneId ? { ...item, title: result.title } : item) });
      setEditingMilestoneId(null); setEditingMilestoneTitle("");
    } catch (failure) { setMilestoneError(failure instanceof Error ? failure.message : "Couldn’t update this milestone."); }
    finally { setBusy(false); }
  }

  async function moveMilestone(milestoneId: string, direction: "up" | "down") {
    if (!selected) return;
    const index = selected.milestones.findIndex(item => item.id === milestoneId);
    const target = direction === "up" ? index - 1 : index + 1;
    if (target < 0 || target >= selected.milestones.length) return;
    setBusy(true); setMilestoneError("");
    try {
      await accountRequest(`/api/goals/${selected.id}/milestones/${milestoneId}/move`, { method: "POST", body: JSON.stringify({ direction }) });
      const milestones = [...selected.milestones];
      [milestones[index], milestones[target]] = [milestones[target], milestones[index]];
      setSelected({ ...selected, milestones: milestones.map((item, position) => ({ ...item, position: position + 1 })) });
    } catch (failure) { setMilestoneError(failure instanceof Error ? failure.message : "Couldn’t reorder milestones."); }
    finally { setBusy(false); }
  }

  async function removeMilestone(milestoneId: string, title: string) {
    if (!selected || !window.confirm(`Remove “${title}”?`)) return;
    setBusy(true); setMilestoneError("");
    try {
      await accountRequest(`/api/goals/${selected.id}/milestones/${milestoneId}`, { method: "DELETE" });
      setSelected({ ...selected, milestones: selected.milestones.filter(item => item.id !== milestoneId).map((item, position) => ({ ...item, position: position + 1 })) });
    } catch (failure) { setMilestoneError(failure instanceof Error ? failure.message : "Couldn’t remove this milestone."); }
    finally { setBusy(false); }
  }

  async function updateCommunityPublication(milestoneId: string, publish: boolean) {
    if (!selected) return;
    setShareFeedBusy(true); setShareStatus("");
    try {
      await accountRequest(`/api/goals/${selected.id}/milestones/${milestoneId}/community`, { method: publish ? "POST" : "DELETE", body: publish ? JSON.stringify({}) : undefined });
      setShareFeedPublished(publish);
      setShareStatus(publish ? "Shared to Community. Your profile name, goal, and milestone are public; evidence stays private." : "Removed from Community. The public link remains active.");
    } catch (failure) {
      setShareStatus(failure instanceof Error ? failure.message : "Couldn’t update Community sharing.");
    } finally { setShareFeedBusy(false); }
  }

  function downloadMilestoneCard(milestone: GoalDetail["milestones"][number]) {
    if (!selected) return;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350"><rect width="1080" height="1350" fill="#F8F9F5"/><rect x="56" y="56" width="968" height="1238" rx="48" fill="#152034"/><circle cx="150" cy="154" r="30" fill="#CFF240"/><text x="205" y="172" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="42" font-weight="700">nudge</text><text x="120" y="390" fill="#CFF240" font-family="Arial,sans-serif" font-size="28" letter-spacing="4">MILESTONE COMPLETE</text><text x="120" y="510" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="52" font-weight="700">${escapeXml(milestone.title)}</text><foreignObject x="120" y="610" width="840" height="300"><div xmlns="http://www.w3.org/1999/xhtml" style="font-family:Arial,sans-serif;color:#D3DAE3;font-size:36px;line-height:1.4;overflow-wrap:anywhere">${escapeXml(selected.title)}</div></foreignObject><rect x="120" y="1030" width="840" height="2" fill="#455167"/><text x="120" y="1110" fill="#D3DAE3" font-family="Arial,sans-serif" font-size="26">Confirmed by a goal reviewer</text><text x="120" y="1180" fill="#D3DAE3" font-family="Arial,sans-serif" font-size="24">Shared by the goal owner</text></svg>`;
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "nudge-milestone.svg";
    link.click();
    URL.revokeObjectURL(url);
  }

  async function inviteReviewer(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const data = await accountRequest<{ invitation: { acceptanceLink: string; role: "reviewer" | "participant" } }>(`/api/goals/${selected.id}/invitations`, { method: "POST", body: JSON.stringify({ email: inviteEmail, role: inviteRole }) });
      setInviteEmail("");
      setInvitationLinkRole(data.invitation.role);
      setNotice(`${data.invitation.role === "participant" ? "Goal participant" : "Reviewer"} invitation created. It is pending acceptance.`);
      setInvitationLink(data.invitation.acceptanceLink);
      await refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Couldn’t create the invitation."); }
    finally { setBusy(false); }
  }
  async function updateLeaderboardOptIn(optIn: boolean) {
    if (!selected || !["owner", "participant"].includes(selected.user_role)) return;
    const goalId = selected.id;
    setLeaderboardBusy(true); setLeaderboardStatus("");
    try {
      const result = await accountRequest<{ leaderboardOptIn: boolean }>(`/api/goals/${goalId}/leaderboard-opt-in`, { method: "PUT", body: JSON.stringify({ optIn }) });
      setSelected(current => current?.id === goalId ? { ...current, leaderboardOptIn: result.leaderboardOptIn } : current);
      setLeaderboardStatus(result.leaderboardOptIn ? "You opted in for this goal." : "You opted out for this goal.");
    } catch (failure) {
      setLeaderboardStatus(failure instanceof Error ? failure.message : "Couldn’t update your leaderboard choice.");
    } finally { setLeaderboardBusy(false); }
  }
  async function removeReviewer(reviewerId: string, reviewerName: string, replacementReviewerId: string) {
    if (!selected) return;
    const replacement = selected.members.find(member => member.id === replacementReviewerId);
    const confirmation = replacement
      ? `Remove ${reviewerName} from this goal and move their open check-ins to ${replacement.name}? Completed review history will be kept.`
      : `Remove ${reviewerName} from this goal? If open check-ins remain, you will need to choose a replacement before removal can finish.`;
    if (!window.confirm(confirmation)) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const result = await accountRequest<{ reassignedCheckIns: number }>(`/api/goals/${selected.id}/reviewers/${reviewerId}`, {
        method: "DELETE",
        body: JSON.stringify(replacement ? { replacementReviewerId } : {}),
      });
      setNotice(result.reassignedCheckIns
        ? `${result.reassignedCheckIns} open ${result.reassignedCheckIns === 1 ? "check-in was" : "check-ins were"} moved to ${replacement?.name}. ${reviewerName} no longer has access; review history is preserved.`
        : `${reviewerName} was removed. Completed review history is preserved.`);
      await refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Couldn’t remove the reviewer."); }
    finally { setBusy(false); }
  }
  async function submitCheckIn(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const requestKey = operationKey || createOperationKey();
      const endpoint = correctionTargetId
        ? `/api/check-ins/${correctionTargetId}/resubmissions`
        : `/api/goals/${selected.id}/check-ins`;
      const receipt = await accountRequest<{ receipt: boolean; duplicate?: boolean }>(endpoint, { method: "POST", body: makeSubmissionForm(evidence, requestKey, evidenceFiles, selectedMilestoneId) });
      if (!receipt.receipt) throw new Error("Nudge did not acknowledge the submission. Your draft is still here.");
      try { sessionStorage.removeItem(`${checkInDraftPrefix}${user?.id}:${selected.id}`); } catch { setDraftStatus("The check-in was received, but its local draft could not be cleared."); }
      setEvidence("");
      setOperationKey("");
      setCorrectionTargetId(null);
      setEvidenceFiles([]);
      setFileError("");
      setDraftStatus("");
      setNotice(receipt.duplicate ? "This submission was already received. Waiting for review." : correctionTargetId ? "Correction submitted. Waiting for review." : "Evidence submitted. Waiting for review.");
      await refresh();
    } catch (failure) {
      setError(failure instanceof TypeError || !navigator.onLine
        ? "Couldn’t reach Nudge. Your draft is kept in this tab; reconnect and submit again. It has not been submitted."
        : failure instanceof Error ? failure.message : "Couldn’t submit the check-in. Your draft is still here.");
    }
    finally { setBusy(false); }
  }
  async function reviewCheckIn(checkInId: string, decision: "confirmed" | "correction_requested") {
    const reason = reviewReasons[checkInId]?.trim() || "";
    if (decision === "correction_requested" && reason.length < 3) {
      setReviewErrors(current => ({ ...current, [checkInId]: "Explain what needs correcting in at least 3 characters." }));
      return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      await accountRequest(`/api/check-ins/${checkInId}/review`, { method: "POST", body: JSON.stringify({ decision, reason: decision === "correction_requested" ? reason : "" }) });
      setReviewErrors(current => ({ ...current, [checkInId]: "" }));
      setNotice(decision === "confirmed" ? "Friend confirmation recorded." : "Correction requested.");
      await refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Couldn’t save the review."); }
    finally { setBusy(false); }
  }
  async function disputeCheckIn(checkInId: string) {
    const reason = disputeReasons[checkInId]?.trim() || "";
    if (reason.length < 3) {
      setError("Explain the dispute in at least 3 characters.");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      await accountRequest(`/api/check-ins/${checkInId}/disputes`, { method: "POST", body: JSON.stringify({ reason }) });
      setNotice("Dispute submitted. Progress remains pending review until resolution.");
      await refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Couldn’t submit the dispute."); }
    finally { setBusy(false); }
  }
  async function resolveDispute(checkInId: string, disputeId: string, resolution: "confirmed" | "correction_requested") {
    const reason = disputeResolutionReasons[disputeId]?.trim() || "";
    if (reason.length < 3) {
      setError("Explain the dispute resolution in at least 3 characters.");
      return;
    }
    setBusy(true); setError(""); setNotice("");
    try {
      await accountRequest(`/api/check-ins/${checkInId}/disputes/${disputeId}/resolve`, { method: "POST", body: JSON.stringify({ resolution, reason }) });
      setNotice(resolution === "confirmed" ? "Dispute resolved. The check-in is confirmed." : "Dispute resolved. A correction is required.");
      await refresh();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Couldn’t resolve the dispute."); }
    finally { setBusy(false); }
  }
  async function openGoal(goalId: string) {
    try {
      const data = await accountRequest<{ goal: GoalDetail }>(`/api/goals/${goalId}`);
      setSelected(data.goal); setNotice("");
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Couldn’t open the goal."); }
  }
  if (liveAccounts && user) {
    const scheduleTimezone = user.timezone || "Africa/Lagos";
    const scheduleToday = localCalendarDate(scheduleTimezone);
    const reviewers = selected?.members.filter(member => member.role === "reviewer") ?? [];
    const todayLabel = new Intl.DateTimeFormat("en", {
      weekday: "long", month: "long", day: "numeric", timeZone: user.timezone,
    }).format(new Date());
    const waitingOnSelectedGoal = selected?.checkIns.filter(checkIn => checkIn.state === "submitted").length || 0;
    const dayState = selected?.todaySchedule?.state;
    const focusAction = selected?.user_role === "reviewer"
      ? { href: "#review-inbox", label: "Open review inbox" }
      : dayState && !["due_today", "past_due"].includes(dayState)
        ? { href: "#progress-history", label: "View progress history" }
        : { href: "#today-checkin", label: "Record your work" };
    return <AppShell user={user} onLogout={() => void logout()}>
      <div className="today-page">
        <section className="today-welcome" aria-labelledby="today-heading">
          <div className="today-welcome-copy">
            <p className="today-date">{todayLabel} <span>·</span> {user.timezone}</p>
            <h1 id="today-heading">A little progress, {user.name}.</h1>
            <p>Choose a small piece of work you can finish. When it’s ready, send a check-in to your reviewer.</p>
          </div>
          <div className="today-stats" aria-label="Your accountability summary">
            <article><span>{goals.length}</span><small>{goals.length === 1 ? "goal" : "goals"}</small></article>
            <article><span>{reviewInbox.length}</span><small>to review</small></article>
            <article><span>{waitingOnSelectedGoal}</span><small>awaiting review</small></article>
          </div>
        </section>
        {error ? <p role="alert" className="auth-error-summary">{error} <a href="/login/">Log in</a></p> : null}
        {notice ? <p className="account-notice" role="status">{notice}</p> : null}
        {invitationLink ? <p className="account-invite-link"><strong>{invitationLinkRole === "participant" ? "Goal participant" : "Reviewer"} invite:</strong>{" "}<a href={invitationLink}>{invitationLink}</a></p> : null}

        <section className="today-focus" aria-label="Today’s focus">
          {selected ? <>
            <div className="today-focus-main">
              <p className="today-focus-label"><span className="today-focus-dot" />YOUR CURRENT GOAL · {selected.category}</p>
              <h2 id="focus-heading">{selected.title}</h2>
              <div className="today-first-action">
                <span>YOUR NEXT ACTION</span>
                <p>{selected.description || "Choose one small piece of this goal you can finish in your next session."}</p>
              </div>
              {selected.schedule && selected.user_role !== "reviewer" ? <p>{scheduleStateMessage(selected.schedule, selected.todaySchedule)}</p> : null}
              <a className="button button-lime" href={focusAction.href}>{focusAction.label}<span aria-hidden="true">→</span></a>
            </div>
            <div className="today-focus-progress">
              <span>{selected.confirmed}</span>
              <strong>friend-confirmed check-ins</strong>
              <small>Progress updates after a friend confirms your submission.</small>
            </div>
          </> : <div className="today-empty-focus">
            <div><p className="today-focus-label">YOUR FIRST STEP</p><h2 id="focus-heading">Choose a goal to begin.</h2><p>Your goals stay private by default. You can invite a friend to review evidence when you’re ready.</p></div>
            <button type="button" className="button button-lime" onClick={() => setCreating(true)}>Create a goal<Plus size={18} /></button>
          </div>}
        </section>

        <div className="today-section-heading"><div><p className="auth-kicker">YOUR ACCOUNTABILITY</p><h2>Goals and reviews</h2></div><span>{todayLabel}</span></div>
        <div className="account-grid">
          <section className="account-goals" aria-labelledby="goals-heading">
            <div className="account-section-head"><div><p className="auth-kicker">ACTIVE COMMITMENTS</p><h2 id="goals-heading">My goals</h2></div><button className="icon-button" type="button" onClick={() => setCreating(value => !value)} aria-label={creating ? "Close goal creator" : "Create goal"}><Plus size={20} /></button></div>
            {creating ? <form className="account-create" onSubmit={createGoal}>
              <div className="auth-field"><label htmlFor="goal-title">Goal name</label><input id="goal-title" value={goalTitle} maxLength={180} onChange={event => setGoalTitle(event.target.value)} required /></div>
              <div className="auth-field"><label htmlFor="goal-category">Category</label><select id="goal-category" value={goalCategory} onChange={event => { const category = event.target.value as "coding" | "gym" | "learning"; setGoalCategory(category); if (category !== "coding") { setVerificationMethod("friend_review"); setGithubRepositoryId(""); } }}><option value="coding">Coding</option><option value="gym">Gym</option><option value="learning">Learning</option></select></div>
              <div className="auth-field"><label htmlFor="goal-description">What can you finish in your first session? <span className="optional-label">(optional)</span></label><textarea id="goal-description" aria-describedby="goal-milestone-example" value={goalDescription} maxLength={280} rows={3} placeholder="One small action you can start today" onChange={event => setGoalDescription(event.target.value)} /><small className="auth-field-hint" id="goal-milestone-example">Keep it small and concrete. For example, “{milestoneExamples[goalCategory]}”</small></div>
              <div className="goal-plan-tools"><button className="button onboarding-back" type="button" disabled={planGenerating || !goalTitle.trim()} onClick={() => void generateGoalPlan()}>{planGenerating ? "Drafting a plan…" : "Draft milestones with AI"}</button><p className="auth-field-hint">Optional. Your goal and first action are sent to the planning service. Review and edit every milestone before saving.</p>{planError ? <p role="alert" className="auth-field-error">{planError}</p> : null}</div>
              {planMilestones.length ? <fieldset className="goal-plan-draft"><legend>Plan draft · edit before saving</legend><ol>{planMilestones.map((milestone, index) => <li key={index}><label className="visually-hidden" htmlFor={`goal-plan-${index}`}>Milestone {index + 1}</label><input id={`goal-plan-${index}`} maxLength={120} value={milestone} onChange={event => setPlanMilestones(current => current.map((value, itemIndex) => itemIndex === index ? event.target.value : value))} /><button type="button" className="milestone-management" aria-label={`Remove milestone ${index + 1}`} onClick={() => { setPlanMilestones(current => current.filter((_, itemIndex) => itemIndex !== index)); setUsePlanMilestones(false); }}>Remove</button></li>)}</ol><label className="goal-plan-accept"><input type="checkbox" checked={usePlanMilestones} onChange={event => setUsePlanMilestones(event.target.checked)} />Add this edited plan when I create the goal</label><p className="auth-field-hint">AI suggestions are a starting point. You choose what becomes part of your goal.</p></fieldset> : null}
              <fieldset className="goal-proof-options">
                <legend>How will you track this goal?</legend>
                <label>
                  <input type="radio" name="goal-proof-method" value="friend_review" checked={verificationMethod === "friend_review"} onChange={() => { setVerificationMethod("friend_review"); setGithubRepositoryId(""); setGithubState(current => ({ ...current, error: "" })); }} />
                  <span><strong>Check-ins and friend review</strong><small>Submit evidence in Nudge. A reviewer confirms it.</small></span>
                </label>
                {goalCategory === "coding" ? <label>
                  <input type="radio" name="goal-proof-method" value="github_activity" checked={verificationMethod === "github_activity"} onChange={() => { setVerificationMethod("github_activity"); setGithubState(current => ({ ...current, error: "" })); }} />
                  <span><strong>Link a GitHub repository</strong><small>Repository setup is available; activity sync is not yet surfaced in the dashboard. Check-ins and friend review remain the progress workflow.</small></span>
                </label> : null}
                {goalCategory === "coding" && verificationMethod === "github_activity" ? <div className="goal-github-setup">
                  {githubState.loading ? <p role="status">Checking GitHub connection…</p> : githubState.connection?.status === "connected" ? <>
                    <p>Connected to GitHub{githubState.connection.login ? ` as ${githubState.connection.login}` : ""}.</p>
                    <label htmlFor="goal-github-repository">Repository for this goal</label>
                    <select id="goal-github-repository" value={githubRepositoryId} onChange={event => { setGithubRepositoryId(event.target.value); setGithubState(current => ({ ...current, error: "" })); }} required>
                      <option value="">Choose a repository</option>
                      {githubState.repositories.map(repository => <option key={repository.id} value={repository.id}>{repository.fullName}{repository.private ? " (private)" : ""}</option>)}
                    </select>
                    {!githubState.repositories.length ? <p>{githubState.error ? "Repository choices could not be loaded." : "No repositories are available to this GitHub App installation yet."}</p> : null}
                  </> : githubState.available ? <>
                    <p>{githubState.connection?.status === "reauthorization_required" ? "Reconnect GitHub before choosing a repository." : "Connect GitHub to choose a repository for this goal."}</p>
                    <button className="button onboarding-back" type="button" disabled={busy || githubState.loading} onClick={() => void connectGithubForGoal()}>Connect GitHub</button>
                  </> : <p>The GitHub App is not configured on this server yet. You can still create this goal with check-ins and friend review.</p>}
                  {githubState.error ? <p className="auth-field-error" role="alert">{githubState.error}</p> : null}
                  <p className="auth-field-hint">This links the repository to this goal only. Nudge does not publish to GitHub or treat activity as verified achievement.</p>
                </div> : null}
              </fieldset>
              <ScheduleFields
                idPrefix="new-goal"
                weekdays={selectedWeekdays}
                dueTime={scheduleDueTime}
                timezone={scheduleTimezone}
                startDate={scheduleStartDate || scheduleToday}
                endDate={scheduleEndDate}
                today={scheduleToday}
                error={scheduleError}
                focusRef={newScheduleFocusRef}
                onWeekdayChange={day => { setSelectedWeekdays(days => days.includes(day) ? days.filter(value => value !== day) : [...days, day].sort((a, b) => a - b)); setScheduleError(""); }}
                onDueTimeChange={setScheduleDueTime}
                onStartDateChange={setScheduleStartDate}
                onEndDateChange={setScheduleEndDate}
              />
              <button className="button button-dark" type="submit" disabled={busy}>{busy ? "Creating…" : "Create active goal"}</button>
              <p className="goal-schedule-note">You can adjust future check-in days after creating your goal.</p>
            </form> : null}
            {goals.length ? <div className="goal-list">{goals.map(goal => <button key={goal.id} type="button" className={selected?.id === goal.id ? "goal-list-item is-active" : "goal-list-item"} onClick={() => void openGoal(goal.id)}><span><strong>{goal.title}</strong><small>{goal.category} · {goal.confirmed} confirmed</small></span><span className="goal-state">{goal.status}</span></button>)}</div> : !creating ? <div className="account-empty"><p>Create a goal to begin the accountability loop.</p></div> : null}
          </section>
          {selected ? <section className="account-detail" aria-labelledby="selected-goal">
            <p className="auth-kicker">{selected.category.toUpperCase()} · {selected.timezone}</p><h2 id="selected-goal">{selected.title}</h2>{selected.description ? <p className="account-description">{selected.description}</p> : null}
            <div className="goal-proof-summary"><strong>{selected.verification_method === "github_activity" ? `GitHub repository · ${selected.github_repository_name || "repository unavailable"}` : "Check-ins and friend review"}</strong><p>{selected.verification_method === "github_activity" ? "Check recent activity below. Commits are only a signal; check-ins and authorized friend review remain the progress workflow." : "Progress updates only after Nudge receives a check-in and an authorized reviewer confirms it."}</p></div>
            {selected.verification_method === "github_activity" && selected.github_repository_name && selected.user_role !== "reviewer" ? <GithubActivitySync key={selected.id} goalId={selected.id} repository={selected.github_repository_name} /> : null}
            <div className="account-metric"><strong>{selected.confirmed}</strong><span>confirmed check-ins</span></div>
            <section className="goal-milestones" aria-labelledby="milestones-heading">
              <div className="account-section-head"><div><p className="auth-kicker">YOUR PLAN</p><h3 id="milestones-heading">Milestones</h3></div><span>{selected.milestones.length}</span></div>
              {selected.milestones.length ? <ol className="milestone-list">{selected.milestones.map((milestone, index) => <li key={milestone.id}><span aria-hidden="true">{milestone.position}</span><div className="milestone-copy">{editingMilestoneId === milestone.id ? <form className="milestone-edit-form" onSubmit={updateMilestone}><label className="sr-only" htmlFor={`milestone-edit-${milestone.id}`}>Edit milestone name</label><input id={`milestone-edit-${milestone.id}`} value={editingMilestoneTitle} minLength={3} maxLength={180} onChange={event => setEditingMilestoneTitle(event.target.value)} required /><button type="submit" disabled={busy}>Save</button><button type="button" onClick={() => setEditingMilestoneId(null)}>Cancel</button></form> : <><strong>{milestone.title}</strong><small>{milestone.status === "completed" ? "Completed · reviewer confirmed" : milestone.status === "awaiting_review" ? "Awaiting reviewer confirmation" : milestone.status === "correction_requested" ? "Correction requested · update your evidence" : "Planned · evidence and review still required"}</small>{milestone.status === "completed" && selected.user_role !== "reviewer" ? <button type="button" className="milestone-share-link" onClick={() => { setShareMilestoneId(milestone.id); setShareStatus(""); setShareUrl(""); setShareExists(false); setShareFeedPublished(false); }}>Preview share card</button> : null}</>}{selected.user_role === "owner" && !editingMilestoneId ? <div className="milestone-management"><button type="button" disabled={busy || index === 0} aria-label={`Move ${milestone.title} up`} onClick={() => void moveMilestone(milestone.id, "up")}>Move up</button><button type="button" disabled={busy || index === selected.milestones.length - 1} aria-label={`Move ${milestone.title} down`} onClick={() => void moveMilestone(milestone.id, "down")}>Move down</button><button type="button" disabled={busy} onClick={() => { setEditingMilestoneId(milestone.id); setEditingMilestoneTitle(milestone.title); }}>Rename</button><button type="button" disabled={busy || milestone.status !== "planned"} title={milestone.status !== "planned" ? "Milestones with check-in history can’t be removed." : undefined} onClick={() => void removeMilestone(milestone.id, milestone.title)}>Remove</button></div> : null}</div></li>)}</ol> : <p className="account-empty-copy">Break your goal into a few outcomes you can recognize along the way.</p>}
              {milestoneError ? <p role="alert" className="auth-field-error">{milestoneError}</p> : null}
              {shareMilestoneId ? (() => {
                const milestone = selected.milestones.find(item => item.id === shareMilestoneId);
                return milestone ? <div className="milestone-share-preview" aria-label="Share card preview">
                  <div className="account-section-head"><strong>Preview to share</strong><button type="button" className="milestone-share-link" onClick={() => setShareMilestoneId(null)}>Close preview</button></div>
                  <p>Only the goal and confirmed milestone appear. Check-in notes, photos, and reviewer comments stay private.</p>
                  <article><span>NUDGE · MILESTONE COMPLETE</span><h4>{milestone.title}</h4><p>{selected.title}</p><small>Confirmed by a goal reviewer</small></article>
                  <div className="milestone-share-actions">
                    <button type="button" className="button button-dark" onClick={() => downloadMilestoneCard(milestone)}>Download card</button>
                    <button type="button" className="button onboarding-back" onClick={async () => { try { await navigator.clipboard.writeText(`${milestone.title} · ${selected.title} · Completed with Nudge`); setShareStatus("Card text copied."); } catch { setShareStatus("Clipboard access is unavailable. You can download the card instead."); } }}>Copy text</button>
                  </div>
                  <div className="milestone-share-link-actions">
                    <button type="button" className="button button-dark" disabled={busy || shareSettingsLoading} onClick={async () => {
                      setBusy(true); setShareStatus("");
                      try {
                        const result = await accountRequest<{ url: string; feedPublished: boolean }>(`/api/goals/${selected.id}/milestones/${milestone.id}/share`, { method: "POST", body: JSON.stringify({}) });
                        setShareUrl(result.url); setShareExists(true); setShareFeedPublished(result.feedPublished);
                        setShareStatus(result.feedPublished ? "Link replaced. Community sharing stays on; the goal and milestone remain public, and evidence stays private." : "Anyone with this link can view the goal and confirmed milestone.");
                      } catch (failure) { setShareStatus(failure instanceof Error ? failure.message : "Couldn’t create the share link."); }
                      finally { setBusy(false); }
                    }}>{shareUrl ? "Replace share link" : "Create share link"}</button>
                    {shareUrl ? <><button type="button" className="button onboarding-back" onClick={async () => { try { await navigator.clipboard.writeText(shareUrl); setShareStatus("Share link copied."); } catch { setShareStatus("Clipboard access is unavailable. Select and copy the link below."); } }}>Copy link</button><input className="milestone-share-url" aria-label="Public milestone link" readOnly value={shareUrl} /><button type="button" className="milestone-share-link" disabled={busy} onClick={async () => { setBusy(true); try { await accountRequest(`/api/goals/${selected.id}/milestones/${milestone.id}/share`, { method: "DELETE" }); setShareUrl(""); setShareExists(false); setShareFeedPublished(false); setShareStatus("Share link revoked."); } catch (failure) { setShareStatus(failure instanceof Error ? failure.message : "Couldn’t revoke the share link."); } finally { setBusy(false); } }}>Revoke link</button></> : null}
                  </div>
                  <section className="community-publish-controls" aria-label="Community sharing settings">
                    <div><strong>Community feed</strong><p>This is separate from your private evidence and the share link. Your profile name, goal, and milestone will be public.</p></div>
                    {shareSettingsLoading ? <p className="auth-field-hint">Loading sharing settings…</p> : shareExists ? <button className="button onboarding-back" type="button" disabled={shareFeedBusy} onClick={() => void updateCommunityPublication(milestone.id, !shareFeedPublished)}>{shareFeedBusy ? "Saving…" : shareFeedPublished ? "Remove from Community" : "Share to Community"}</button> : <p className="auth-field-hint">Create a public milestone link before adding it to Community.</p>}
                    {shareFeedPublished ? <a href="/community/">View Community feed</a> : null}
                  </section>
                  {shareStatus ? <p role="status" className="auth-field-hint">{shareStatus}</p> : null}
                </div> : null;
              })() : null}
              {selected.user_role === "owner" ? <form className="milestone-form" onSubmit={addMilestone}><label htmlFor="milestone-title">Add a milestone</label><div><input id="milestone-title" value={milestoneTitle} maxLength={180} minLength={3} onChange={event => setMilestoneTitle(event.target.value)} placeholder="For example, publish the project page" required /><button className="button button-dark" type="submit" disabled={busy || milestoneTitle.trim().length < 3}>{busy ? "Adding…" : "Add"}</button></div>{milestoneError ? <p role="alert" className="auth-field-error">{milestoneError}</p> : null}</form> : null}
            </section>
            {selected.user_role !== "reviewer" ? selected.schedule ? <>
              <GoalScheduleSummary schedule={selected.schedule} today={selected.todaySchedule} />
              {selected.user_role === "owner" || selected.user_role === "participant" ? <button type="button" className="button onboarding-back schedule-edit-button" disabled={busy} onClick={beginScheduleEdit}>Edit schedule</button> : null}
              {scheduleEditing ? <form className="goal-schedule goal-schedule-setup" onSubmit={addGoalSchedule}>
                <p className="auth-kicker">NEW SCHEDULE VERSION</p>
                <h3 id="schedule-edit-heading">Change your weekly schedule</h3>
                <ScheduleFields
                  idPrefix="edit-schedule"
                  weekdays={selectedWeekdays}
                  dueTime={scheduleDueTime}
                  timezone={selected.schedule.timezone}
                  startDate={scheduleStartDate || scheduleToday}
                  endDate={scheduleEndDate}
                  today={scheduleToday}
                  error={scheduleError}
                  focusRef={existingScheduleFocusRef}
                  onWeekdayChange={day => { setSelectedWeekdays(days => days.includes(day) ? days.filter(value => value !== day) : [...days, day].sort((a, b) => a - b)); setScheduleError(""); }}
                  onDueTimeChange={setScheduleDueTime}
                  onStartDateChange={setScheduleStartDate}
                  onEndDateChange={setScheduleEndDate}
                />
                <button className="button button-dark" type="submit" disabled={busy}>{busy ? "Saving…" : "Save new schedule version"}</button>
                <button className="button onboarding-back" type="button" disabled={busy} onClick={() => setScheduleEditing(false)}>Cancel</button>
                <p className="goal-schedule-note">The change applies from the selected date. Past occurrences and check-in history remain unchanged.</p>
              </form> : null}
            </> : <form className="goal-schedule goal-schedule-setup" onSubmit={addGoalSchedule}>
              <p className="auth-kicker">NO SCHEDULE YET</p>
              <h3 id="schedule-heading">Set your weekly check-in days</h3>
              <ScheduleFields
                idPrefix="existing-goal"
                weekdays={selectedWeekdays}
                dueTime={scheduleDueTime}
                timezone={scheduleTimezone}
                startDate={scheduleStartDate || scheduleToday}
                endDate={scheduleEndDate}
                today={scheduleToday}
                error={scheduleError}
                focusRef={existingScheduleFocusRef}
                onWeekdayChange={day => { setSelectedWeekdays(days => days.includes(day) ? days.filter(value => value !== day) : [...days, day].sort((a, b) => a - b)); setScheduleError(""); }}
                onDueTimeChange={setScheduleDueTime}
                onStartDateChange={setScheduleStartDate}
                onEndDateChange={setScheduleEndDate}
              />
              <button className="button button-dark" type="submit" disabled={busy}>{busy ? "Saving schedule…" : "Save weekly schedule"}</button>
              <p className="goal-schedule-note">Once set, this schedule cannot be edited in this release. Later schedule versions need an explicit effective-date rule.</p>
            </form> : null}
            {selected.user_role === "owner" || selected.user_role === "participant" ? <section className="leaderboard-opt-in" aria-labelledby="leaderboard-opt-in-heading">
              <div><p className="auth-kicker">GOAL LEADERBOARD</p><h3 id="leaderboard-opt-in-heading">Choose whether to join</h3><p>If standings are available, your display name and aggregate score are visible to members of this goal. Your check-ins, evidence, and public profile stay private.</p></div>
              <label className="leaderboard-toggle"><input type="checkbox" checked={Boolean(selected.leaderboardOptIn)} disabled={leaderboardBusy} onChange={event => void updateLeaderboardOptIn(event.target.checked)} /><span>Include me in this goal’s leaderboard</span></label>
              {leaderboardStatus ? <p role="status" className="auth-field-hint">{leaderboardStatus}</p> : null}
            </section> : null}
            {selected.user_role === "owner" || selected.user_role === "participant" ? <section className="goal-leaderboard" aria-labelledby="goal-leaderboard-heading">
              <div className="account-section-head"><div><p className="auth-kicker">GOAL-SCOPED RANKINGS</p><h3 id="goal-leaderboard-heading">Goal leaderboard</h3></div><button type="button" className="leaderboard-refresh" disabled={goalLeaderboardLoading} onClick={() => setGoalLeaderboardReload(version => version + 1)}>{goalLeaderboardLoading ? "Refreshing…" : "Refresh standings"}</button></div>
              <p className="goal-leaderboard-explainer">Scores use scheduled check-ins in a rolling 28-day window after a seven-day local wait. Confirmed check-ins count; open reviews and disputes are held, while a correction request or matured date without a submission counts as zero. No streaks or penalties are used.</p>
              {goalLeaderboardLoading ? <p role="status" className="auth-field-hint">Loading this goal’s standings…</p> : goalLeaderboardError ? <div><p role="alert" className="auth-field-error">{goalLeaderboardError}</p><button type="button" className="leaderboard-refresh" onClick={() => setGoalLeaderboardReload(version => version + 1)}>Try again</button></div> : goalLeaderboard?.available ? <ol className="goal-leaderboard-list" aria-label="Ranked goal participants">{goalLeaderboard.entries.map(entry => <li key={entry.memberId}>
                <span className="leaderboard-rank" aria-label={`Rank ${entry.rank}`}>{entry.rank}</span>
                <div className="leaderboard-member"><strong>{entry.name}</strong><small>{entry.confirmedOccurrences} of {entry.eligibleOccurrences} eligible scheduled check-ins confirmed</small></div>
                <strong className="leaderboard-score">{entry.scorePercent}%</strong>
              </li>)}</ol> : goalLeaderboard ? <p className="goal-leaderboard-empty">Standings will appear when at least two opted-in goal members meet the history requirement: four eligible scheduled check-ins spanning at least 14 local days.</p> : null}
            </section> : null}
            {selected.user_role === "owner" ? <>
              <form className="invite-form" onSubmit={inviteReviewer}><label htmlFor="invite-email">Invite someone to this goal</label><div><input id="invite-email" type="email" value={inviteEmail} maxLength={254} onChange={event => setInviteEmail(event.target.value)} placeholder="friend@example.com" required /><select aria-label="Invitation role" value={inviteRole} onChange={event => setInviteRole(event.target.value as "reviewer" | "participant")}><option value="reviewer">Reviewer</option><option value="participant">Goal participant</option></select><button className="button button-dark" type="submit" disabled={busy}><Send size={17} />Invite</button></div><p className="auth-field-hint">Reviewers can assess private evidence. Participants join the goal with their own schedule and progress; they cannot review evidence.</p></form>
              <section className="reviewer-management" aria-labelledby="reviewers-heading">
                <div className="account-section-head"><div><p className="auth-kicker">REVIEWER ACCESS</p><h3 id="reviewers-heading">Accepted reviewers</h3></div></div>
                {reviewers.length ? <ul className="reviewer-list">{reviewers.map(reviewer => {
                  const alternatives = reviewers.filter(member => member.id !== reviewer.id);
                  const savedReplacement = reviewerReplacementIds[reviewer.id];
                  const replacementReviewerId = alternatives.some(member => member.id === savedReplacement)
                    ? savedReplacement
                    : alternatives[0]?.id || "";
                  return <li className="reviewer-row" key={reviewer.id}>
                    <div className="reviewer-info"><strong>{reviewer.name}</strong><small>Assigned to review private check-in evidence</small></div>
                    <div className="reviewer-actions">
                      {alternatives.length ? <label className="reviewer-replacement" htmlFor={`reviewer-replacement-${reviewer.id}`}>
                        <span>Move open check-ins to</span>
                        <select
                          id={`reviewer-replacement-${reviewer.id}`}
                          value={replacementReviewerId}
                          onChange={event => setReviewerReplacementIds(current => ({ ...current, [reviewer.id]: event.target.value }))}
                        >
                          {alternatives.map(alternative => <option key={alternative.id} value={alternative.id}>{alternative.name}</option>)}
                        </select>
                      </label> : null}
                      <button
                        type="button"
                        className="button onboarding-back"
                        disabled={busy}
                        onClick={() => void removeReviewer(reviewer.id, reviewer.name, replacementReviewerId)}
                      ><X size={16} />Remove</button>
                    </div>
                  </li>;
                })}</ul> : <p className="account-empty-copy">No accepted reviewers yet. Submitted check-ins will wait until a reviewer accepts an invitation.</p>}
                <p className="reviewer-management-note">Removing a reviewer transfers submitted or correction-requested check-ins to the selected reviewer. Completed review history stays intact. If no replacement is selected, removal is blocked while open check-ins remain.</p>
              </section>
            </> : null}
            {selected.user_role !== "reviewer" ? <form className="checkin-form" id="today-checkin" onSubmit={submitCheckIn}>
              {selected.milestones.length ? <div className="auth-field"><label htmlFor="checkin-milestone">Milestone for this check-in <span className="optional-label">(optional)</span></label><select id="checkin-milestone" value={selectedMilestoneId} onChange={event => setSelectedMilestoneId(event.target.value)}><option value="">General goal progress</option>{selected.milestones.map(milestone => <option key={milestone.id} value={milestone.id}>{milestone.title}</option>)}</select><p className="auth-field-hint">A milestone completes only after your reviewer confirms its evidence.</p></div> : null}
              {correctionTargetId ? <p className="auth-kicker">RESPONDING TO A CORRECTION REQUEST</p> : null}
              <label htmlFor="evidence">{correctionTargetId ? "Update your progress" : "What did you work on?"}</label>
              <textarea ref={evidenceFocusRef} id="evidence" value={evidence} minLength={3} maxLength={5000} rows={4} onChange={event => updateEvidence(event.target.value)} placeholder="Describe the work you completed. This text stays in this tab until you submit…" required aria-describedby="draft-status evidence-images-hint" />
              <p className="draft-status" id="draft-status" role="status">{draftStatus || "Your draft stays in this tab. It is not shared or submitted until you choose Submit."}</p>
              <div className="evidence-upload">
                <label htmlFor="evidence-images">Attach photos <span className="optional-label">(optional)</span></label>
                <input id="evidence-images" type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={chooseEvidenceFiles} aria-describedby="evidence-images-hint" />
                <p className="auth-field-hint" id="evidence-images-hint">JPEG, PNG, or WebP · up to 3 images · 10 MB each. Photos are private to you and your assigned reviewer. Photos are not restored after a page reload.</p>
                {fileError ? <p className="auth-field-error" role="alert">{fileError}</p> : null}
                {evidenceFiles.length ? <div className="evidence-file-list">
                  {evidenceFiles.map((file, index) => <figure className="evidence-file" key={`${file.name}-${file.lastModified}-${index}`}>
                    {evidencePreviewUrls[index] ? <img src={evidencePreviewUrls[index]} alt={`Preview of ${file.name}`} /> : null}
                    <figcaption>{file.name} · {(file.size / (1024 * 1024)).toFixed(1)} MB</figcaption>
                    <button type="button" className="evidence-remove" aria-label={`Remove ${file.name}`} onClick={() => setEvidenceFiles(current => current.filter((_, fileIndex) => fileIndex !== index))}><X size={18} /></button>
                  </figure>)}
                </div> : null}
              </div>
              <button className="button button-lime" type="submit" disabled={busy}>{busy ? "Sending check-in…" : correctionTargetId ? "Resubmit for review" : "Submit check-in"}</button>
              {correctionTargetId ? <button className="button onboarding-back checkin-cancel" type="button" disabled={busy} onClick={cancelCorrection}>Cancel correction edit</button> : null}
            </form> : null}
            <div className="checkin-history" id="progress-history" tabIndex={-1}>
              <div className="account-section-head"><h3>Progress history</h3></div>
              {selected.checkIns.length ? selected.checkIns.map(checkIn => <article key={checkIn.id} className="checkin-item">
                <div className="checkin-icon">{checkIn.state === "confirmed" ? <Check size={18} /> : <Clock3 size={18} />}</div>
                <div>
                  <strong>{checkIn.dispute_status === "open" ? "Dispute open · progress held" : checkIn.state === "confirmed" ? "Friend confirmed" : checkIn.state === "correction_requested" ? "Correction requested" : "Waiting for review"}</strong>
                  {checkIn.state === "submitted" && checkIn.reviewer_reminded_at ? <p className="reviewer-policy-note">This review is still waiting. Nudge will assign an accepted backup reviewer after 48 hours when one is available. Reviewer delay does not create a miss or penalty.</p> : null}
                  <SubmissionHistory checkIn={checkIn} />
                  {checkIn.state === "correction_requested" && checkIn.user_id === user.id && checkIn.dispute_status !== "open" ? <button type="button" className="button onboarding-back checkin-resubmit" disabled={busy} onClick={() => beginCorrection(checkIn)}>Revise and resubmit</button> : null}
                  {["confirmed", "correction_requested"].includes(checkIn.state) && checkIn.user_id === user.id && checkIn.dispute_status === "none" ? <div className="dispute-form">
                    <label htmlFor={`dispute-reason-${checkIn.id}`}>Dispute this review</label>
                    <textarea id={`dispute-reason-${checkIn.id}`} rows={3} maxLength={500} value={disputeReasons[checkIn.id] || ""} onChange={event => setDisputeReasons(current => ({ ...current, [checkIn.id]: event.target.value }))} />
                    <button type="button" className="button onboarding-back" disabled={busy} onClick={() => void disputeCheckIn(checkIn.id)}>Submit dispute</button>
                  </div> : null}
                </div>
              </article>) : <p className="account-empty-copy">No evidence submitted yet.</p>}
            </div>
          </section> : null}
          <section className="account-review" id="review-inbox" aria-labelledby="review-heading">
            <div className="account-section-head"><div><p className="auth-kicker">ASSIGNED TO YOU</p><h2 id="review-heading">Review inbox</h2></div><UserRoundCheck size={22} /></div>
            <PushReminderSettings />
            {reviewInbox.length ? reviewInbox.map(checkIn => <article className="review-card" key={checkIn.id}>
              <p className="auth-kicker">{checkIn.goal_title || "Nudge goal"}{checkIn.dispute_status === "open" ? " · DISPUTE" : ""}</p>
              <h3>{checkIn.user_name}</h3>
              {checkIn.reviewer_reminded_at ? <p className="reviewer-policy-note" role="status">This review has been waiting more than 24 hours. Please review it when you can; reviewer delay does not affect the member’s progress or penalties.</p> : null}
              <SubmissionHistory checkIn={checkIn} />
              {checkIn.dispute_status === "open" ? checkIn.disputes.filter(dispute => dispute.status === "open").map(dispute => <div className="dispute-resolution" key={dispute.id}>
                <p><strong>Open dispute:</strong> {dispute.reason}</p>
                <label htmlFor={`dispute-resolution-${dispute.id}`}>Resolution reason</label>
                <textarea id={`dispute-resolution-${dispute.id}`} rows={3} maxLength={500} value={disputeResolutionReasons[dispute.id] || ""} onChange={event => setDisputeResolutionReasons(current => ({ ...current, [dispute.id]: event.target.value }))} />
                <div>
                  <button type="button" className="button button-lime" disabled={busy} onClick={() => void resolveDispute(checkIn.id, dispute.id, "confirmed")}>Confirm outcome</button>
                  <button type="button" className="button onboarding-back" disabled={busy} onClick={() => void resolveDispute(checkIn.id, dispute.id, "correction_requested")}>Require correction</button>
                </div>
              </div>) : <>
                <label htmlFor={`review-reason-${checkIn.id}`}>Correction request note <span className="optional-label">(required to request a correction)</span></label>
                <textarea id={`review-reason-${checkIn.id}`} maxLength={500} rows={3} value={reviewReasons[checkIn.id] || ""} aria-describedby={reviewErrors[checkIn.id] ? `review-error-${checkIn.id}` : undefined} onChange={event => { setReviewReasons(current => ({ ...current, [checkIn.id]: event.target.value })); setReviewErrors(current => ({ ...current, [checkIn.id]: "" })); }} />
                {reviewErrors[checkIn.id] ? <p id={`review-error-${checkIn.id}`} className="auth-field-error" role="alert">{reviewErrors[checkIn.id]}</p> : null}
                <div><button type="button" className="button button-lime" disabled={busy} onClick={() => void reviewCheckIn(checkIn.id, "confirmed")}>Confirm</button><button type="button" className="button onboarding-back" disabled={busy} onClick={() => void reviewCheckIn(checkIn.id, "correction_requested")}>Request correction</button></div>
              </>}
            </article>) : <p className="account-empty-copy">No evidence is waiting for your review.</p>}
          </section>
        </div>
      </div>
    </AppShell>;
  }

  return <div className="auth-page"><a className="skip-link" href="#dashboard-preview">Skip to dashboard preview</a><AccountHeader /><main className="account-home" id="dashboard-preview"><p className="auth-kicker">YOUR ACCOUNTABILITY DASHBOARD</p><h1>Your next chapter starts here.</h1>{error ? <p role="alert" className="auth-error-summary">{error} <a href="/login/">Log in</a></p> : null}{!liveAccounts ? <><p className="auth-intro">This is a design preview. To explore the setup journey, start with onboarding.</p><a className="button button-dark" href="/onboarding/">Explore onboarding</a></> : !error ? <p role="status">Loading your profile…</p> : null}</main><AccountFooter /></div>;
}
