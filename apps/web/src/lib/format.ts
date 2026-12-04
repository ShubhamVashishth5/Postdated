const pad = (n: number) => String(n).padStart(2, "0");

/** Value for <input type="datetime-local">, in the user's time zone. */
export function toLocalInput(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Parses a datetime-local value as local time. NaN if empty or invalid. */
export const fromLocalInput = (value: string): number => (value ? new Date(value).getTime() : NaN);

const when = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});
const whenWithYear = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/** "Fri 5 Dec, 9:00 pm"; adds the year when it isn't this year. */
export function formatWhen(ms: number): string {
  return new Date(ms).getFullYear() === new Date().getFullYear() ? when.format(ms) : whenWithYear.format(ms);
}

/** "3d 4h 12m", "4:12:09", "12:09". */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const d = Math.floor(total / 86400);
  const h = Math.floor((total % 86400) / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}:${pad(m)}:${pad(s)}`;
  return `${m}:${pad(s)}`;
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[i]}`;
}

/** The next whole hour at least an hour from now. */
export function defaultUnlock(now = Date.now()): number {
  const hour = 60 * 60 * 1000;
  return Math.ceil((now + hour) / hour) * hour;
}
