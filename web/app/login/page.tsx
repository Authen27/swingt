"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { signInMessage } from "@/lib/passcode";

/** Owner sign-in: email and passcode, with a one-time email code as the fallback (and the way to set a first passcode). */
export default function LoginPage() {
  const router = useRouter();
  const [mode, setMode] = useState<"passcode" | "code">("passcode");
  const [email, setEmail] = useState("");
  const [passcode, setPasscode] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const switchTo = (m: "passcode" | "code") => { setMode(m); setError(null); setSent(false); setCode(""); setPasscode(""); };

  async function withPasscode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.signInWithPassword({ email, password: passcode });
    setBusy(false);
    setPasscode("");
    if (error) setError(signInMessage(error.message));
    else { router.replace("/"); router.refresh(); } // drop pages cached while signed out
  }

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
    setBusy(false);
    if (error) setError(signInMessage(error.message));
    else setSent(true);
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.verifyOtp({ email, token: code, type: "email" });
    setBusy(false);
    if (error) setError(signInMessage(error.message));
    else { router.replace("/"); router.refresh(); } // drop pages cached while signed out
  }

  const input = "w-full rounded-md border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700";
  const button = "w-full rounded-md bg-neutral-900 px-3 py-2 text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900";
  const link = "text-sm text-neutral-500 underline underline-offset-2 hover:text-neutral-800 dark:hover:text-neutral-200";
  const emailField = (
    <input type="email" required placeholder="Email" aria-label="Email" autoComplete="username" value={email}
      onChange={(e) => setEmail(e.target.value)} className={input} />
  );

  return (
    <main className="mx-auto max-w-sm px-4 py-20">
      <h1 className="text-2xl font-semibold">swingT</h1>
      <p className="mt-1 text-sm text-neutral-500">{mode === "passcode" ? "Sign in with your passcode." : "Sign in with a one-time code sent to your email."}</p>
      {mode === "passcode" ? (
        <form onSubmit={withPasscode} className="mt-6 space-y-3">
          {emailField}
          <input type="password" required placeholder="Passcode" aria-label="Passcode" autoComplete="current-password" value={passcode}
            onChange={(e) => setPasscode(e.target.value)} className={input} />
          <button disabled={busy} className={button}>Sign in</button>
        </form>
      ) : !sent ? (
        <form onSubmit={sendCode} className="mt-6 space-y-3">
          {emailField}
          <button disabled={busy} className={button}>Send code</button>
        </form>
      ) : (
        <form onSubmit={verify} className="mt-6 space-y-3">
          <p className="text-sm">Code sent to {email}.</p>
          <input inputMode="numeric" required placeholder="6-digit code" aria-label="6-digit code" autoComplete="one-time-code" value={code}
            onChange={(e) => setCode(e.target.value.trim())} className={input} />
          <button disabled={busy} className={button}>Sign in</button>
        </form>
      )}
      {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
      <p className="mt-6">
        {mode === "passcode"
          ? <button type="button" className={link} onClick={() => switchTo("code")}>Email me a one-time code instead</button>
          : <button type="button" className={link} onClick={() => switchTo("passcode")}>Use my passcode instead</button>}
      </p>
      {mode === "code" && <p className="mt-2 text-xs text-neutral-500">No passcode yet? Sign in with a code, then set one on the System page.</p>}
    </main>
  );
}
