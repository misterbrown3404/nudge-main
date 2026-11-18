export const integrationCategories = ["coding", "gym", "learning"] as const;
export type IntegrationCategory = (typeof integrationCategories)[number];
export type IntegrationAccess = "planned" | "access" | "mobile" | "research";
export type Integration = {
  id: string;
  name: string;
  category: IntegrationCategory;
  mark: string;
  color: string;
  access: IntegrationAccess;
  description: string;
  evidence: string;
  limitation: string;
  requirement: string;
  docs: string;
  metric: string;
  defaultTarget: number;
  maxTarget: number;
  scopeLabel: string;
  scopePlaceholder: string;
};

export const accessLabels: Record<IntegrationAccess, string> = {
  planned: "Planned integration",
  access: "Access required",
  mobile: "Mobile app needed",
  research: "Under consideration",
};

export const integrations: Integration[] = [
  {
    id: "todoist", name: "Todoist", category: "learning", mark: "✓", color: "coral", access: "planned",
    description: "Turn the tasks you already finish into visible, everyday momentum.",
    evidence: "Completed tasks and their completion dates, filtered to the work that belongs to your goal.",
    limitation: "A checked task is self-reported. Friend confirmation can add another layer of evidence.",
    requirement: "An authorized Todoist connection and access to the relevant tasks. You won’t need to give Nudge your Todoist password.",
    docs: "https://developer.todoist.com/api/v1/", metric: "Completed tasks per scheduled day", defaultTarget: 3, maxTarget: 100,
    scopeLabel: "Project or label to track", scopePlaceholder: "e.g. Learning, #study, or my coding project",
  },
  {
    id: "github", name: "GitHub", category: "coding", mark: "GH", color: "navy", access: "planned",
    description: "Give your next shipped feature a little accountability.",
    evidence: "Qualifying commits and repository activity that match the task you agreed to.",
    limitation: "Activity proves a change happened; it doesn’t automatically prove code quality or understanding.",
    requirement: "A GitHub App connection with minimal read permissions on the repositories you choose.",
    docs: "https://docs.github.com/en/rest/commits/commits", metric: "Qualifying contributions per scheduled day", defaultTarget: 1, maxTarget: 100,
    scopeLabel: "Repository to include", scopePlaceholder: "e.g. your-name/your-project",
  },
  {
    id: "gitlab", name: "GitLab", category: "coding", mark: "GL", color: "peach", access: "planned",
    description: "Keep your project moving, one meaningful change at a time.",
    evidence: "Repository commits and changes, with merge-request activity assessed against your goal.",
    limitation: "Repository access and task-specific qualification rules are still required.",
    requirement: "An authorized account with permission to read the project you select.",
    docs: "https://docs.gitlab.com/api/commits/", metric: "Qualifying contributions per scheduled day", defaultTarget: 1, maxTarget: 100,
    scopeLabel: "Project to include", scopePlaceholder: "e.g. your-group/your-project",
  },
  {
    id: "wakatime", name: "WakaTime", category: "coding", mark: "W", color: "sand", access: "planned",
    description: "Make room for focused coding, and see the time add up.",
    evidence: "Tracked coding time and daily summaries from your editor activity.",
    limitation: "Tracked time is an activity signal, not proof that a deliverable is complete.",
    requirement: "An authorized WakaTime OAuth connection and supported editor tracking.",
    docs: "https://wakatime.com/developers/", metric: "Tracked coding minutes per scheduled day", defaultTarget: 45, maxTarget: 1440,
    scopeLabel: "Project filter (optional)", scopePlaceholder: "e.g. nudge-web; leave blank for all projects",
  },
  {
    id: "codeforces", name: "Codeforces", category: "coding", mark: "CF", color: "blue", access: "planned",
    description: "Turn problem-solving practice into a routine you can stick to.",
    evidence: "Submissions, verdicts, and problem identifiers from the official API.",
    limitation: "The handle must belong to you. Repeating an old solve should not count as a new problem.",
    requirement: "Your Codeforces handle and an account-ownership check before live verification.",
    docs: "https://codeforces.com/apiHelp/methods?locale=en", metric: "New accepted problems per scheduled day", defaultTarget: 1, maxTarget: 100,
    scopeLabel: "Codeforces handle", scopePlaceholder: "e.g. your_handle",
  },
  {
    id: "hackerrank", name: "HackerRank for Work", category: "coding", mark: "HR", color: "mint", access: "access",
    description: "Bring an organized assessment into your learning journey.",
    evidence: "Candidate assessment status and results from an authorized organization.",
    limitation: "This is enterprise assessment access, not a feed of everyday community practice.",
    requirement: "An eligible HackerRank for Work organization and its approved integration access.",
    docs: "https://support.hackerrank.com/articles/2067417637-api-overview", metric: "Assessments per scheduled day", defaultTarget: 1, maxTarget: 20,
    scopeLabel: "Assessment or organization reference", scopePlaceholder: "e.g. my campus assessment",
  },
  {
    id: "google-health", name: "Google Health", category: "gym", mark: "G", color: "blue", access: "access",
    description: "Bring supported Fitbit and Pixel Watch activity into the picture.",
    evidence: "Available health and fitness metrics from supported devices and sources.",
    limitation: "We still need to validate the exact data and access. The legacy Fitbit API is retired.",
    requirement: "An approved Google OAuth setup and the permissions needed for your selected activity data.",
    docs: "https://developers.google.com/health", metric: "Activity minutes per scheduled day (proposed)", defaultTarget: 30, maxTarget: 1440,
    scopeLabel: "Activity you want to track", scopePlaceholder: "e.g. workout sessions or walking",
  },
  {
    id: "garmin", name: "Garmin Connect", category: "gym", mark: "GC", color: "navy", access: "access",
    description: "Let recorded activities support the routine you’re building.",
    evidence: "Authorized activity records and health summaries from supported Garmin devices.",
    limitation: "Business access, capacity, and available data depend on the developer program tier.",
    requirement: "Garmin Connect business integration access and the participant’s consent.",
    docs: "https://developer.garmin.com/gc-developer-program/overview/", metric: "Recorded activity minutes per scheduled day", defaultTarget: 30, maxTarget: 1440,
    scopeLabel: "Activity to include", scopePlaceholder: "e.g. strength training or running",
  },
  {
    id: "strava", name: "Strava", category: "gym", mark: "S", color: "peach", access: "access",
    description: "Give recorded workouts a place in your personal progress.",
    evidence: "Activity details from the athlete account that authorizes access.",
    limitation: "Strava restricts sharing imported data with other users. Squad and leaderboard use needs separate validation.",
    requirement: "OAuth authorization, app capacity, and confirmation that the proposed use meets Strava’s terms.",
    docs: "https://developers.strava.com/docs/getting-started/", metric: "Recorded activity minutes per scheduled day", defaultTarget: 30, maxTarget: 1440,
    scopeLabel: "Activity to include", scopePlaceholder: "e.g. running or cycling",
  },
  {
    id: "apple-health", name: "Apple HealthKit", category: "gym", mark: "♥", color: "rose", access: "mobile",
    description: "A future mobile route for workouts recorded on your Apple devices.",
    evidence: "Health and workout records the user authorizes the native app to read.",
    limitation: "HealthKit is a native framework. This website cannot connect to its store directly.",
    requirement: "A future Nudge mobile app with HealthKit support and explicit permissions for the required data.",
    docs: "https://developer.apple.com/documentation/healthkit", metric: "Workout minutes", defaultTarget: 30, maxTarget: 1440,
    scopeLabel: "Activity", scopePlaceholder: "Workouts",
  },
  {
    id: "health-connect", name: "Health Connect", category: "gym", mark: "HC", color: "mint", access: "mobile",
    description: "A future Android connection for the activity you choose to share.",
    evidence: "Authorized exercise and fitness records on supported Android devices.",
    limitation: "This needs a native Android integration, not a website-only connection.",
    requirement: "A future Android app, supported data sources, and permissions for the selected records.",
    docs: "https://developer.android.com/health-and-fitness/health-connect", metric: "Exercise minutes", defaultTarget: 30, maxTarget: 1440,
    scopeLabel: "Activity", scopePlaceholder: "Exercise sessions",
  },
  {
    id: "moodle", name: "Moodle", category: "learning", mark: "M", color: "peach", access: "access",
    description: "Put a course milestone on your accountability roadmap.",
    evidence: "Activity and course completion status from your learning site.",
    limitation: "The institution must authorize access. Some course completion rules are self-reported.",
    requirement: "Permission from the relevant Moodle site and access to its completion functions.",
    docs: "https://docs.moodle.org/dev/Web_service_API_functions", metric: "Completed activities per scheduled day", defaultTarget: 1, maxTarget: 100,
    scopeLabel: "Course or learning site", scopePlaceholder: "e.g. Introduction to Python",
  },
  {
    id: "canvas", name: "Canvas LMS", category: "learning", mark: "C", color: "rose", access: "access",
    description: "Make steady course progress part of your everyday plan.",
    evidence: "Module requirements and course progress from an authorized course.",
    limitation: "Access depends on the course and institution. Completion does not automatically establish mastery.",
    requirement: "An authorized Canvas account and access to the relevant institution’s course data.",
    docs: "https://developerdocs.instructure.com/services/canvas/resources/courses", metric: "Completed requirements per scheduled day", defaultTarget: 1, maxTarget: 100,
    scopeLabel: "Course to include", scopePlaceholder: "e.g. Data Structures 101",
  },
  {
    id: "leetcode", name: "LeetCode", category: "coding", mark: "LC", color: "sand", access: "research",
    description: "A candidate for bringing daily problem-solving into Nudge.",
    evidence: "We’re investigating an officially supported way to check problem-solving progress.",
    limitation: "A suitable supported progress integration has not been confirmed. It is not a promised live connector.",
    requirement: "A reliable, permitted integration route. We will not ask for session cookies or promise unsupported access.",
    docs: "https://leetcode.com/", metric: "Solved problems", defaultTarget: 1, maxTarget: 100,
    scopeLabel: "Account", scopePlaceholder: "Under consideration",
  },
  {
    id: "duolingo", name: "Duolingo", category: "learning", mark: "D", color: "lime", access: "research",
    description: "A candidate for keeping language-learning practice consistent.",
    evidence: "We’re investigating a supported route to language-learning activity.",
    limitation: "A suitable supported progress integration has not been confirmed. This would cover language practice, not generic reading.",
    requirement: "A supported integration and clear permission to access the necessary progress data.",
    docs: "https://www.duolingo.com/", metric: "Learning sessions", defaultTarget: 1, maxTarget: 100,
    scopeLabel: "Account", scopePlaceholder: "Under consideration",
  },
];

export type IntegrationPreference = {
  category: IntegrationCategory;
  scope: string;
  target: number;
  friendReview: boolean;
};
export type IntegrationPreferences = Record<string, IntegrationPreference>;
export const INTEGRATION_STORAGE_KEY = "nudge.integration-preferences.v1";

export function parseIntegrationPreferences(raw: string | null): IntegrationPreferences {
  if (!raw) return {};
  const data: unknown = JSON.parse(raw);
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  const result: IntegrationPreferences = {};
  for (const provider of integrations) {
    const value = (data as Record<string, unknown>)[provider.id];
    if (!value || typeof value !== "object" || provider.access === "mobile" || provider.access === "research") continue;
    const item = value as Record<string, unknown>;
    if (!integrationCategories.includes(item.category as IntegrationCategory) || (provider.id !== "todoist" && item.category !== provider.category) || typeof item.scope !== "string" || item.scope.length > 160 || !Number.isInteger(item.target) || (item.target as number) < 1 || (item.target as number) > provider.maxTarget || typeof item.friendReview !== "boolean") continue;
    result[provider.id] = item as IntegrationPreference;
  }
  return result;
}
