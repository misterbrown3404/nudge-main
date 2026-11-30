export const integrationCategories = ["coding", "gym", "learning"] as const;
export type IntegrationCategory = (typeof integrationCategories)[number];

export type Integration = {
  id: "todoist" | "github";
  name: string;
  categories: IntegrationCategory[];
  description: string;
  evidence: string;
  limitation: string;
  status: "goal_setup" | "planned";
};

export const integrations: Integration[] = [
  {
    id: "todoist",
    name: "Todoist",
    categories: ["coding", "gym", "learning"],
    description: "Planned: bring completed tasks into a goal you choose.",
    evidence: "No Todoist account connection or task import exists yet.",
    limitation: "A completed task is self-reported activity, not independent proof of learning or a workout.",
    status: "planned",
  },
  {
    id: "github",
    name: "GitHub",
    categories: ["coding"],
    description: "Link one repository to a coding goal and keep a human in the loop.",
    evidence: "Goal-specific repository setup is implemented; user-facing activity sync is not available yet.",
    limitation: "Repository activity is only a signal. It does not verify code quality, understanding, or achievement.",
    status: "goal_setup",
  },
];
