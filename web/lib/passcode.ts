/** Passcode sign-in (owner request 2026-12-10). Supabase stores and checks the passcode; the app never keeps it. */

export const PASSCODE_MIN = 8;
export const PASSCODE_MAX = 72; // bcrypt's limit in Supabase Auth

/** What's wrong with a new passcode, in plain words, or null if it's fine. */
export function passcodeProblem(next: string, confirm: string): string | null {
  if (next.length < PASSCODE_MIN) return `Use at least ${PASSCODE_MIN} characters.`;
  if (next.length > PASSCODE_MAX) return `Use at most ${PASSCODE_MAX} characters.`;
  if (next !== confirm) return "The two passcodes don't match.";
  return null;
}

/** Supabase's sign-in errors as the owner should read them. Never says which of email or passcode was wrong. */
export function signInMessage(raw: string): string {
  if (/invalid login credentials/i.test(raw)) return "That email and passcode don't match.";
  if (/rate limit/i.test(raw)) return "Too many attempts. Wait a few minutes, then try again.";
  return raw;
}
