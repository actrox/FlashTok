"use client";

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";

/** localStorage-backed state, SSR safe: hydration happens in an effect. */
export function useStoredState<T>(
  key: string,
  initial: T,
  normalize?: (value: unknown) => T,
): [T, Dispatch<SetStateAction<T>>, boolean] {
  const [value, setValue] = useState<T>(initial);
  const [hydrated, setHydrated] = useState(false);
  const normalizeRef = useRef(normalize);
  normalizeRef.current = normalize;

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        setValue(normalizeRef.current ? normalizeRef.current(parsed) : (parsed as T));
      }
    } catch {
      // Corrupted or blocked storage: keep the in-memory default.
    } finally {
      setHydrated(true);
    }
  }, [key]);

  useEffect(() => {
    if (!hydrated) return;
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch {
      // Private mode / quota exceeded: the app still works for this session.
    }
  }, [key, value, hydrated]);

  return [value, setValue, hydrated];
}
