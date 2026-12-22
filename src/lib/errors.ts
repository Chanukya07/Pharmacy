/** An error whose message is meant for the person using the app. */
export class UserError extends Error {}

export type FormState = { error?: string; ok?: boolean } | null;

/**
 * Runs a server action body and turns expected failures into a message. Next.js hides thrown
 * error messages in production, so they must be returned instead. Unexpected errors still throw.
 */
export async function attempt(fn: () => Promise<unknown>): Promise<FormState> {
  try {
    await fn();
    return { ok: true };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    const err = e as { name?: string; code?: string; issues?: { path: PropertyKey[]; message: string }[] };
    if (err.name === "ZodError" && err.issues) return { error: "Check: " + err.issues.map((i) => i.path.join(".") || i.message).join(", ") };
    if (err.code === "P2002") return { error: "That already exists" };
    throw e;
  }
}
