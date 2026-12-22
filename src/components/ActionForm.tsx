"use client";
import { useActionState } from "react";
import type { FormState } from "@/lib/errors";

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;

/** A form that shows the server action's error message next to it. */
export default function ActionForm({ action, className, children }: { action: Action; className?: string; children: React.ReactNode }) {
  const [state, formAction, pending] = useActionState(action, null);
  return (
    <form action={formAction} className={className}>
      <fieldset disabled={pending} className="contents">{children}</fieldset>
      {state?.error && <p role="alert" className="col-span-full text-sm text-red-600">{state.error}</p>}
    </form>
  );
}
