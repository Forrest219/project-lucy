import { useEffect, useRef, useState } from "react";

/** Pause (ms) between the last keystroke and the server-side filter request. */
export const SEARCH_QUERY_DEBOUNCE_MS = 300;

/**
 * Debounce the value used to build server queries (never the input or URL).
 *
 * The URL still follows every keystroke (url-driven input Spec D4); only the
 * request that consumes the text waits for typing to settle. Clearing to ""
 * applies immediately so "清除筛选" does not wait for the debounce window.
 */
export function useDebouncedSearchValue(
  value: string,
  delayMs: number = SEARCH_QUERY_DEBOUNCE_MS
): string {
  const [applied, setApplied] = useState(value);
  // An empty value applies on the same render so clearing never waits.
  const cleared = value === "";
  const current = cleared ? value : applied;
  useEffect(() => {
    if (cleared || delayMs <= 0) {
      setApplied(value);
      return;
    }
    const timer = window.setTimeout(() => setApplied(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs, cleared]);
  return current;
}

/**
 * Keep the last committed value while a debounced filter is still pending so
 * the query key stays (old filter + old context) until the new filter commits.
 */
export function useStableWhilePending<T>(value: T, pending: boolean): T {
  const stableRef = useRef(value);
  const current = pending ? stableRef.current : value;
  if (!pending) stableRef.current = value;
  return current;
}

export function useStablePage(page: number, pending: boolean): number {
  return useStableWhilePending(page, pending);
}

/**
 * Debounce several explicit query fields as ONE unit, preserving each field's
 * name and simultaneous presence. A tuple whose fields are all empty applies
 * immediately so "清除筛选" never waits.
 */
export function useDebouncedStringTuple<T extends readonly string[]>(
  values: T,
  delayMs: number = SEARCH_QUERY_DEBOUNCE_MS
): T {
  const signature = values.join("\u0000");
  const [applied, setApplied] = useState({ signature, values });
  const cleared = values.every((value) => value === "");
  const current = cleared ? values : applied.values;
  useEffect(() => {
    if (cleared || delayMs <= 0 || applied.signature === signature) {
      if (applied.signature !== signature) setApplied({ signature, values });
      return;
    }
    const timer = window.setTimeout(() => setApplied({ signature, values }), delayMs);
    return () => window.clearTimeout(timer);
  }, [signature, delayMs, cleared, applied.signature]);
  return current as T;
}
