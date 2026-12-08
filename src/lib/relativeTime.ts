// src/lib/relativeTime.ts

/** "just now", "3 minutes ago", "2 hours ago", "yesterday", "5 days ago", then the date. For the activity and trash lists of a share. */
export function ago(iso: string, now = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 60) return "just now";
  const unit = (n: number, word: string) =>
    `${n} ${word}${n === 1 ? "" : "s"} ago`;
  if (s < 3600) return unit(Math.floor(s / 60), "minute");
  if (s < 86_400) return unit(Math.floor(s / 3600), "hour");
  const days = Math.floor(s / 86_400);
  if (days === 1) return "yesterday";
  if (days < 14) return unit(days, "day");
  return new Date(then).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}
