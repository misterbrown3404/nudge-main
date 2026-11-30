export type AuthMode = "signup" | "login" | "recovery";
export type AuthFields = { name: string; email: string; password: string };
export type AuthErrors = Partial<Record<keyof AuthFields, string>>;

/** UI validation only. A future auth adapter must use the provider's authoritative result. */
export function validateAuthPreview(mode: AuthMode, fields: AuthFields): AuthErrors {
  const errors: AuthErrors = {};
  if (mode === "signup" && !fields.name.trim()) errors.name = "Tell us what to call you.";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email.trim())) errors.email = "Enter an email address, like you@example.com.";
  if (mode !== "recovery" && !fields.password) errors.password = "Enter your password.";
  else if (mode === "signup" && (fields.password.length < 12 || fields.password.length > 128)) errors.password = "Use 12–128 characters for your password.";
  return errors;
}

export const authPreviewCopy = {
  signup: { title: "Give your goals a day one.", description: "A little structure. Your people in your corner. A starting point that’s yours.", action: "Check sign-up form", status: "Form checked. No account was created and no details were sent or saved." },
  login: { title: "Back for your next small step.", description: "Your goals deserve another day of showing up. Let’s pick up where you left off.", action: "Check login form", status: "Fields checked. No sign-in request was sent and you haven’t been signed in." },
  recovery: { title: "A fresh start for your password.", description: "A forgotten password shouldn’t get in the way of your next small step.", action: "Check recovery form", status: "Email format checked. No recovery email was sent." },
} satisfies Record<AuthMode, { title: string; description: string; action: string; status: string }>;
