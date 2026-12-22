"use client";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import type { FormState } from "@/lib/errors";

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;
type Props = { action: Action; className?: string; children: React.ReactNode; keepValues?: boolean; clearOnSuccess?: boolean };

/**
 * A form that shows the server action's error message next to it. React 19 resets a form after its
 * action, which put dropdowns back to old values and wiped rejected input; `keepValues` stops that.
 */
export default function ActionForm({ action, className, children, keepValues, clearOnSuccess }: Props) {
  const [state, formAction, pending] = useActionState(action, null);
  const form = useRef<HTMLFormElement>(null);
  const sent = useRef(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    if (!sent.current || pending) return;
    sent.current = false;
    setSaved(!state?.error);
    if (!state?.error && clearOnSuccess) form.current?.reset();
  }, [pending, state, clearOnSuccess]);
  const submit = keepValues
    ? (e: React.FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        sent.current = true; setSaved(false);
        startTransition(() => formAction(fd));
      }
    : undefined;
  return (
    <form ref={form} action={keepValues ? undefined : formAction} onSubmit={submit} className={className}>
      <fieldset disabled={pending} className="contents">{children}</fieldset>
      {state?.error && <p role="alert" className="col-span-full text-sm text-red-600">{state.error}</p>}
      {saved && !pending && <p role="status" className="col-span-full text-sm text-emerald-700">Saved.</p>}
    </form>
  );
}
