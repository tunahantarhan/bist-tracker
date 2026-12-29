'use client';

import { useCallback, useMemo, useSyncExternalStore } from 'react';

const EVENT = 'persistent-state';
// Used when localStorage is blocked (private mode, policies): state then lasts for the page visit
const memory = new Map<string, string>();

function subscribe(onChange: () => void) {
  window.addEventListener('storage', onChange); // other tabs
  window.addEventListener(EVENT, onChange); // this tab
  return () => {
    window.removeEventListener('storage', onChange);
    window.removeEventListener(EVENT, onChange);
  };
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return memory.get(key) ?? null;
  }
}

/**
 * State kept in localStorage as JSON and shared by every component (and tab) using the same key.
 * The server render and the first client render use `fallback`, so hydration never mismatches;
 * the stored value follows right after. Pass a module-level constant as `fallback`: its identity
 * is returned while nothing is stored.
 */
export function usePersistentState<T>(key: string, fallback: T): [T, (next: T | ((prev: T) => T)) => void] {
  const raw = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null
  );
  const value = useMemo<T>(() => {
    if (raw == null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }, [raw, fallback]);

  const set = useCallback(
    (next: T | ((prev: T) => T)) => {
      const stored = read(key);
      let prev = fallback;
      if (stored != null) {
        try {
          prev = JSON.parse(stored) as T;
        } catch {}
      }
      const resolved = typeof next === 'function' ? (next as (p: T) => T)(prev) : next;
      const json = JSON.stringify(resolved);
      try {
        window.localStorage.setItem(key, json);
      } catch {
        memory.set(key, json);
      }
      window.dispatchEvent(new Event(EVENT));
    },
    [key, fallback]
  );

  return [value, set];
}
