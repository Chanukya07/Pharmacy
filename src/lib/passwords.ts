/** Passwords that earlier versions seeded or documented. Anyone can guess them. */
export const DEFAULT_PASSWORDS = ["change-me-now", "staff123"];

export function passwordProblem(p: string): string | null {
  if (DEFAULT_PASSWORDS.includes(p)) return "That password is a published default. Choose your own.";
  return p.length < 8 ? "Password must be 8+ characters" : null;
}
