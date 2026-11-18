export const categories = ["coding", "gym", "learning"] as const;
export type Category = (typeof categories)[number];

export const goals: Record<Category, {
  label: string; tag: string; title: string; description: string; duration: string;
  schedule: string; proof: string; tasks: string[]; note: string;
}> = {
  coding: {
    label: "Coding", tag: "FROM SIDE PROJECT TO SHIPPED",
    title: "Finally ship that side project.",
    description: "Turn the idea in your notes into something people can actually use.",
    duration: "30 days", schedule: "4 days a week", proof: "GitHub or friend review",
    tasks: ["Pick one problem worth solving", "Build the smallest useful version", "Share it. Get feedback. Ship again."],
    note: "Small commits. Big main-character energy.",
  },
  gym: {
    label: "Gym", tag: "MAKE SHOWING UP YOUR THING",
    title: "Become a regular. For real.",
    description: "Build a workout routine that fits your life, with rest days included.",
    duration: "4 weeks", schedule: "3 days a week", proof: "Workout proof + friend review",
    tasks: ["Choose three days you can stick to", "Log a workout and share your proof", "Rest, recover, and show up again"],
    note: "Your gym buddy, even when they’re not there.",
  },
  learning: {
    label: "Learning", tag: "LESS BOOKMARKING. MORE KNOWING.",
    title: "Learn the thing you keep saving.",
    description: "Make room for that course, language, or skill. One useful session at a time.",
    duration: "21 days", schedule: "5 days a week", proof: "Exercises + friend review",
    tasks: ["Pick one skill and a clear finish line", "Complete a lesson, then put it to use", "Share what you made or understood"],
    note: "A saved course isn’t a learned skill. Yet.",
  },
};
