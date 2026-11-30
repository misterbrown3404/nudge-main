export const liveAccounts = process.env.NEXT_PUBLIC_AUTH_ENABLED === "true";
export type AccountUser = {
  id: string; name: string; email: string; emailVerified: boolean; bio: string; timezone: string;
  interests: string[]; goalTitle: string; onboardingComplete: boolean; hasAvatar: boolean;
};
export type GoalSchedule = {
  weekdays: number[];
  dueTime: string;
  timezone: string;
  startDate: string;
  endDate: string | null;
  effectiveTo?: string | null;
  version?: number;
};
export type TodayScheduleState = {
  state:
    | "due_today" | "past_due" | "rest_day" | "paused" | "exempt" | "not_started" | "ended"
    | "waiting_review" | "correction_requested" | "confirmed"
    | "extra_waiting_review" | "extra_correction_requested" | "extra_confirmed";
  occurrenceId: string | null;
  localDate: string;
};
export type GoalSummary = {
  id: string; title: string; category: "coding" | "gym" | "learning"; description: string;
  timezone: string; status: "draft" | "active" | "completed" | "paused"; created_at: string;
  user_role: "owner" | "participant" | "reviewer"; confirmed: number; schedule: GoalSchedule | null;
  member_count?: number;
  verification_method: "friend_review" | "github_activity";
  github_repository_name: string | null;
  leaderboardOptIn?: boolean;
};
export type GoalMember = { id: string; name: string; role: "owner" | "participant" | "reviewer"; confirmed?: number };
export type GoalMilestone = { id: string; title: string; position: number; created_at: string; status: "planned" | "awaiting_review" | "correction_requested" | "completed" };
export type CheckInReview = {
  decision: "confirmed" | "correction_requested";
  reason: string;
  reviewed_at: string;
  reviewer_name: string;
};
export type CheckInSubmission = {
  version: number;
  note: string;
  submitted_at: string;
  evidenceIds: string[];
  reviews: CheckInReview[];
};
export type CheckInDispute = {
  id: string;
  submission_version: number;
  reason: string;
  status: "open" | "resolved";
  created_at?: string;
  escalated_at?: string | null;
  escalated_to?: string | null;
  resolution: "confirmed" | "correction_requested" | null;
  resolution_reason: string | null;
  resolved_at: string | null;
  opened_by_name: string;
  resolved_by_name: string | null;
};
export type CheckIn = {
  id: string; goal_id: string; goal_title?: string; user_id: string; user_name?: string; reviewer_id: string | null;
  note: string; state: "submitted" | "confirmed" | "correction_requested"; dispute_status: "none" | "open" | "resolved"; submitted_at: string;
  reviewer_assigned_at?: string | null; reviewer_reminded_at?: string | null;
  submissions: CheckInSubmission[];
  disputes: CheckInDispute[];
};
export type GoalDetail = GoalSummary & {
  ownerName: string; leaderboardOptIn: boolean; members: GoalMember[]; checkIns: CheckIn[];
  milestones: GoalMilestone[];
  scheduleVersions: GoalSchedule[];
  invitations: Array<{ id: string; invited_email: string; role: "reviewer" | "participant"; status: string; expires_at: string }>;
  todaySchedule: TodayScheduleState | null;
};
export type GoalLeaderboard = {
  available: boolean;
  status: "available" | "insufficient_eligible_members";
  requiredQualifyingMembers: number;
  entries: Array<{
    memberId: string;
    name: string;
    rank: number;
    scorePercent: number;
    confirmedOccurrences: number;
    eligibleOccurrences: number;
  }>;
};
export async function accountRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const apiPath = path.startsWith("/api/")
    ? `${path.replace(/\/+$/, "")}/`
    : path;
  const response = await fetch(apiPath, { ...options, credentials: "same-origin", cache: "no-store", headers: { ...(options?.body && typeof options.body === "string" ? { "Content-Type": "application/json" } : {}), ...options?.headers } });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Something went wrong. Please try again.");
  return data as T;
}
export const goalCategories = [
  { id: "coding", name: "Coding", detail: "Ship the project. Build the habit.", example: "Ship my first side project" },
  { id: "gym", name: "Gym", detail: "Show up. Get a little stronger.", example: "Build a consistent workout routine" },
  { id: "learning", name: "Learning", detail: "Make room for something new.", example: "Finish the course I keep putting off" },
] as const;
