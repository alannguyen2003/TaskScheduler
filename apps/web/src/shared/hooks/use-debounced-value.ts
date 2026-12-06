import { useEffect, useState } from "react";

/**
 * `value`, updated only after it has stayed the same for `delayMs` (research R10). A timer in
 * state: it never fetches, so it is not effect-based fetching. The timer is cleared on change and
 * on unmount.
 */
export function useDebouncedValue<T>(
  value: T,
  delayMs: number,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    if (isEqual(value, debounced)) return;
    const timer = setTimeout(() => setDebounced(value), delayMs);
    return () => clearTimeout(timer);
  }, [value, delayMs, debounced, isEqual]);
  return debounced;
}
