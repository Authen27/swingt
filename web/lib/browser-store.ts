"use client";

/**
 * State that lives in the browser: values kept in localStorage, and the current time.
 *
 * Both are read with useSyncExternalStore, so the server and the first browser render agree (the server value is
 * used while hydrating) and React re-renders with the browser's value right after. This replaces "read it in a
 * mount effect, then setState", which React's hooks lint rejects (set-state-in-effect).
 */
import { useCallback, useSyncExternalStore } from "react";

/** How a value is kept as text. `stringify` returning null removes the key. */
export type Codec<T> = { parse: (raw: string) => T | undefined; stringify: (value: T) => string | null };

export const json = <T,>(): Codec<T> => ({
  parse: (raw) => { try { return JSON.parse(raw) as T; } catch { return undefined; } },
  stringify: (v) => JSON.stringify(v),
});

/** A saved "1"/"0" flag (the format the shell has always used). */
export const flag = (on = "1", off = "0"): Codec<boolean> => ({
  parse: (raw) => (raw === on ? true : raw === off ? false : undefined),
  stringify: (v) => (v ? on : off),
});

const listeners = new Set<() => void>();
// Writes that localStorage refused (full or blocked) still show for this visit.
const memory = new Map<string, string | null>();
const cache = new Map<string, { raw: string; value: unknown }>();

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => { listeners.delete(onChange); window.removeEventListener("storage", onChange); };
}

function read(key: string): string | null {
  if (memory.has(key)) return memory.get(key) ?? null;
  try { return localStorage.getItem(key); } catch { return null; }
}

function write(key: string, raw: string | null) {
  try {
    if (raw == null) localStorage.removeItem(key); else localStorage.setItem(key, raw);
    memory.delete(key);
  } catch {
    memory.set(key, raw);
  }
  listeners.forEach((l) => l());
}

/** The saved text → a value, parsed once per distinct text so the same text keeps the same object. */
export function decode<T>(key: string, raw: string | null, fallback: T, codec: Codec<T>): T {
  if (raw == null) return fallback;
  const hit = cache.get(key);
  if (hit && hit.raw === raw) return hit.value as T;
  const parsed = codec.parse(raw);
  const value = parsed === undefined ? fallback : parsed;
  cache.set(key, { raw, value });
  return value;
}

/**
 * A value kept in localStorage under `key`. Pass a `fallback` and `codec` that keep their identity between renders
 * (module constants), so an unchanged value keeps its identity too.
 */
export function useStored<T>(key: string, fallback: T, codec: Codec<T>): [T, (next: T | ((prev: T) => T)) => void] {
  const raw = useSyncExternalStore(subscribe, () => read(key), () => null);
  const value = decode(key, raw, fallback, codec);
  const set = useCallback((next: T | ((prev: T) => T)) => {
    const prev = decode(key, read(key), fallback, codec);
    const v = typeof next === "function" ? (next as (p: T) => T)(prev) : next;
    write(key, codec.stringify(v));
  }, [key, fallback, codec]);
  return [value, set];
}

type Clock = { subscribe: (onChange: () => void) => () => void; get: () => number };
const clocks = new Map<number, Clock>();

/** One shared clock per interval: it ticks only while something on the page reads it. */
function clock(ms: number): Clock {
  const hit = clocks.get(ms);
  if (hit) return hit;
  let now = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const listeners = new Set<() => void>();
  const c: Clock = {
    subscribe(onChange) {
      listeners.add(onChange);
      if (!timer) {
        now = Date.now();
        timer = setInterval(() => { now = Date.now(); listeners.forEach((l) => l()); }, ms);
      }
      return () => {
        listeners.delete(onChange);
        if (!listeners.size && timer) { clearInterval(timer); timer = undefined; }
      };
    },
    get() { if (!now) now = Date.now(); return now; },
  };
  clocks.set(ms, c);
  return c;
}

const serverTime = () => 0;

/** The time in ms, updated every `ms`. 0 on the server and while hydrating, so time-based text can't mismatch. */
export function useNow(ms: number): number {
  const c = clock(ms);
  return useSyncExternalStore(c.subscribe, c.get, serverTime);
}

const never = () => () => {};

/** A browser-only value read once (it has no change event worth following); `server` while rendering on the server. */
export function useBrowserValue<T extends string | number | boolean>(get: () => T, server: T): T {
  return useSyncExternalStore(never, get, () => server);
}
