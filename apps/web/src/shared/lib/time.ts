// Time display and input (research R13). Times travel in UTC and are shown in the browser zone,
// always with the zone named (FR-003).

const DEFAULT_ZONE = "Asia/Ho_Chi_Minh";
const FALLBACK_ZONES = [
  DEFAULT_ZONE,
  "UTC",
  "Asia/Bangkok",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Asia/Kolkata",
  "Australia/Sydney",
  "Europe/London",
  "Europe/Berlin",
  "Europe/Paris",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
];

/** The browser's IANA zone. */
export function browserZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

/** An instant with date, time and zone name, in `zone` (default: the browser zone). */
export function formatInstant(iso: string, zone?: string): string {
  return new Intl.DateTimeFormat(undefined, {
    // dateStyle/timeStyle cannot be combined with timeZoneName, so the parts are explicit.
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
    timeZoneName: "short",
    ...(zone !== undefined ? { timeZone: zone } : {}),
  }).format(new Date(iso));
}

/** Lag as milliseconds with a humanized form: "1 250 ms · 1.3 s". */
export function formatLag(ms: number | null): string {
  if (ms === null) return "—";
  return `${groupDigits(ms)} ms · ${(ms / 1000).toFixed(1)} s`;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** A `Date` as a `datetime-local` value in the browser zone (minute precision). */
export function toLocalInputValue(date: Date): string {
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

/** A `datetime-local` value (local time) as an ISO UTC instant, or `null` if it does not parse. */
export function localInputToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?$/.test(value)) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** Named zones for the recurring-timing select, `Asia/Ho_Chi_Minh` first. */
export function timezoneOptions(): string[] {
  const supported = (Intl as { supportedValuesOf?: (key: "timeZone") => string[] }).supportedValuesOf;
  const zones = typeof supported === "function" ? supported("timeZone") : FALLBACK_ZONES;
  const rest = zones.filter((zone) => zone !== DEFAULT_ZONE && zone !== "UTC");
  return [DEFAULT_ZONE, "UTC", ...rest];
}

/** An integer with thin groups of three digits: 20000 → "20 000". */
export function groupDigits(n: number): string {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, " ");
}
