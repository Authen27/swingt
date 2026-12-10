/**
 * Small app-wide notices (interaction audit I3, I8, I9): "Saved", "Deleted · Undo", "Closed · +1.17R".
 * A module-level store, so a notice and its expiry outlive the page that raised it (a delete still commits
 * after the owner navigates away). Rendered by components/shell/Toaster.tsx.
 */
export type Toast = {
  id: number;
  text: string;
  tone: "ok" | "error" | "info";
  ms: number;
  /** One action, e.g. Undo. Running it dismisses the notice without calling onExpire. */
  action?: { label: string; run: () => void };
  /** Called once when the notice times out or is dismissed, e.g. to commit a delete. Not called after the action. */
  onExpire?: () => void;
};

const MAX = 3;
let list: Toast[] = [];
let next = 0;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function toast(t: { text: string; tone?: Toast["tone"]; ms?: number; action?: Toast["action"]; onExpire?: () => void }): number {
  const item: Toast = { id: ++next, text: t.text, tone: t.tone ?? "info", ms: t.ms ?? 5000, action: t.action, onExpire: t.onExpire };
  const overflow = list.length >= MAX ? list.slice(0, list.length - MAX + 1) : [];
  list = [...list.slice(overflow.length), item];
  emit();
  overflow.forEach((o) => o.onExpire?.()); // pushed out early: commit what it was holding
  setTimeout(() => dismiss(item.id), item.ms);
  return item.id;
}

/** Remove a notice. Its onExpire runs unless `ranAction` is true. */
export function dismiss(id: number, ranAction = false): void {
  const t = list.find((x) => x.id === id);
  if (!t) return;
  list = list.filter((x) => x.id !== id);
  emit();
  if (!ranAction) t.onExpire?.();
}

export function runAction(id: number): void {
  const t = list.find((x) => x.id === id);
  if (!t?.action) return;
  dismiss(id, true);
  t.action.run();
}

export const subscribeToasts = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const getToasts = () => list;
const EMPTY: Toast[] = [];
export const getServerToasts = () => EMPTY;
