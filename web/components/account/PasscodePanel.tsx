"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { passcodeProblem, PASSCODE_MIN } from "@/lib/passcode";
import { Panel } from "@/components/kit";

/**
 * Sign-in status, "Set passcode" and "Sign out" on the System page. The passcode goes straight from this form to
 * Supabase Auth (updateUser); swingT never stores, logs or sends it anywhere else.
 */
export default function PasscodePanel() {
  const router = useRouter();
  const [state, setState] = useState<"loading" | "out" | "in">("loading");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    createClient().auth.getSession()
      .then(({ data }) => live && setState(data.session ? "in" : "out"))
      .catch(() => live && setState("out"));
    return () => { live = false; };
  }, []);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const problem = passcodeProblem(next, confirm);
    if (problem) { setMsg({ ok: false, text: problem }); return; }
    setBusy(true);
    const { error } = await createClient().auth.updateUser({ password: next });
    setBusy(false);
    setNext(""); setConfirm("");
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: "Passcode saved. Use it next time you sign in." });
  }

  async function signOut() {
    await createClient().auth.signOut();
    setState("out");
    router.refresh();
  }

  return (
    <Panel title="Sign-in" className="mt-3">
      {state === "loading" ? <p className="text-body-sm text-[var(--muted)]">Checking…</p>
        : state === "out" ? (
          <p className="text-body-sm text-[var(--muted)]">You&apos;re not signed in. <Link href="/login" className="text-[var(--accent)] hover:underline">Sign in</Link> to set or change your passcode.</p>
        ) : (
          <div className="space-y-3 text-body-sm">
            <div className="flex items-center justify-between">
              <span>Signed in as the owner.</span>
              <button type="button" className="btn" onClick={signOut}>Sign out</button>
            </div>
            <form onSubmit={save} className="flex flex-wrap items-end gap-2">
              <span className="flex flex-col gap-1">
                <label htmlFor="pc-new" className="text-caption text-[var(--muted)]">New passcode</label>
                <input id="pc-new" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className="input w-48" />
              </span>
              <span className="flex flex-col gap-1">
                <label htmlFor="pc-confirm" className="text-caption text-[var(--muted)]">Repeat passcode</label>
                <input id="pc-confirm" type="password" autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className="input w-48" />
              </span>
              <button className="btn btn-primary" disabled={busy}>Set passcode</button>
              <span className="text-caption text-[var(--muted)]">At least {PASSCODE_MIN} characters. Swap it for the email code any time.</span>
            </form>
            {msg && <p role={msg.ok ? "status" : "alert"} className={msg.ok ? "up" : "down"}>{msg.text}</p>}
          </div>
        )}
    </Panel>
  );
}
