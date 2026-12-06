import { useEffect, useState } from "react";

/**
 * The current time, refreshed every `intervalMs`. Render code reads it instead of calling
 * `new Date()`, so renders stay pure and "is this in the past" updates on its own.
 */
export function useNow(intervalMs = 15_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);
  return now;
}
