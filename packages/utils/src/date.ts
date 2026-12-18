export function formatLocalDateISO(y: number, month0: number, day: number): string {
  const month = String(month0 + 1).padStart(2, "0");
  const d = String(day).padStart(2, "0");
  return `${y}-${month}-${d}`;
}

export function toLocalDateISO(date: number | Date): string {
  const d = typeof date === "number" ? new Date(date) : date;
  return formatLocalDateISO(d.getFullYear(), d.getMonth(), d.getDate());
}

export function todayStr(): string {
  return toLocalDateISO(new Date());
}

const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

function parseIsoDateUtc(value: string): number | null {
  const match = ISO_DATE_PATTERN.exec(value);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return ms;
}

export function dayDiff(dateStr: string, today: string): number | null {
  const target = parseIsoDateUtc(dateStr);
  const base = parseIsoDateUtc(today);
  if (target === null || base === null) return null;
  return Math.round((target - base) / DAY_MS);
}

export function dayOffsetStr(dateStr: string, offsetDays: number): string | null {
  const base = parseIsoDateUtc(dateStr);
  if (base === null) return null;
  const d = new Date(base + offsetDays * DAY_MS);
  return formatLocalDateISO(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}
