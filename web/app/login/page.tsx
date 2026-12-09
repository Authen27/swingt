"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false },
    });
    setBusy(false);
    if (error) setError(error.message);
    else setSent(true);
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await createClient().auth.verifyOtp({ email, token: code, type: "email" });
    setBusy(false);
    if (error) setError(error.message);
    else router.replace("/");
  }

  const input =
    "w-full rounded-md border border-neutral-300 bg-transparent px-3 py-2 dark:border-neutral-700";
  const button =
    "w-full rounded-md bg-neutral-900 px-3 py-2 text-white disabled:opacity-50 dark:bg-white dark:text-neutral-900";

  return (
    <main className="mx-auto max-w-sm px-4 py-20">
      <h1 className="text-2xl font-semibold">swingT</h1>
      <p className="mt-1 text-sm text-neutral-500">Sign in with a one-time code.</p>
      {!sent ? (
        <form onSubmit={sendCode} className="mt-6 space-y-3">
          <input type="email" required placeholder="Email" aria-label="Email" value={email}
            onChange={(e) => setEmail(e.target.value)} className={input} />
          <button disabled={busy} className={button}>Send code</button>
        </form>
      ) : (
        <form onSubmit={verify} className="mt-6 space-y-3">
          <p className="text-sm">Code sent to {email}.</p>
          <input inputMode="numeric" required placeholder="6-digit code" aria-label="6-digit code" value={code}
            onChange={(e) => setCode(e.target.value.trim())} className={input} />
          <button disabled={busy} className={button}>Sign in</button>
        </form>
      )}
      {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
    </main>
  );
}
