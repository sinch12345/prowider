// Quota period key, e.g. "2026-12". Always UTC so every part of the app agrees.
export function currentPeriod(date: Date = new Date()): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}