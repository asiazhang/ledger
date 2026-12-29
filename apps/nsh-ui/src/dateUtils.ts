export type PeriodMode = "date" | "month" | "quarter" | "year";

export function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function isValidYMD(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2100) return false;
  if (month < 1 || month > 12) return false;
  if (day < 1 || day > 31) return false;
  const d = new Date(year, month - 1, day);
  return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

export function msToIsoDate(ms: number | null): string | null {
  if (ms === null || !Number.isFinite(ms)) return null;
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

export function isoDateToMs(iso: string | null): number | null {
  if (!iso) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const da = Number(m[3]);
  if (!isValidYMD(y, mo, da)) return null;
  return new Date(y, mo - 1, da).getTime();
}

export interface PeriodParseResult {
  ok: boolean;
  value: string | null;
  error?: string;
}

export function parseManualPeriod(mode: PeriodMode, raw: string): PeriodParseResult {
  const s = raw.trim();
  if (s === "") return { ok: true, value: null };

  if (mode === "date") {
    const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
    if (!m) return { ok: false, value: null, error: "格式应为 YYYY-MM-DD" };
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const da = Number(m[3]);
    if (!isValidYMD(y, mo, da)) return { ok: false, value: null, error: "日期不存在" };
    return { ok: true, value: `${y}-${pad2(mo)}-${pad2(da)}` };
  }

  if (mode === "month") {
    const m = /^(\d{4})[-/.](\d{1,2})$/.exec(s);
    if (!m) return { ok: false, value: null, error: "格式应为 YYYY-MM" };
    const y = Number(m[1]);
    const mo = Number(m[2]);
    if (y < 1900 || y > 2100 || mo < 1 || mo > 12) {
      return { ok: false, value: null, error: "月份无效（01-12）" };
    }
    return { ok: true, value: `${y}-${pad2(mo)}` };
  }

  if (mode === "quarter") {
    const m = /^(\d{4})[-/\s]?[Qq]([1-4])$/.exec(s);
    if (!m) return { ok: false, value: null, error: "格式应为 YYYY-Q1 ~ Q4" };
    const y = Number(m[1]);
    const q = Number(m[2]);
    if (y < 1900 || y > 2100) return { ok: false, value: null, error: "年份超出范围（1900-2100）" };
    return { ok: true, value: `${y}-Q${q}` };
  }

  const m = /^(\d{4})$/.exec(s);
  if (!m) return { ok: false, value: null, error: "格式应为 YYYY" };
  const y = Number(m[1]);
  if (y < 1900 || y > 2100) return { ok: false, value: null, error: "年份超出范围（1900-2100）" };
  return { ok: true, value: String(y) };
}

export function extractYear(value: string | null, fallback = 2026): number {
  if (!value) return fallback;
  const m = /^(\d{4})/.exec(value);
  return m ? Number(m[1]) : fallback;
}

export function decadeStart(year: number): number {
  return Math.floor(year / 10) * 10;
}

export function formatPeriodDisplay(mode: PeriodMode, value: string | null): string {
  if (!value) return "";
  if (mode === "quarter") {
    const m = /^(\d{4})-Q([1-4])$/.exec(value);
    if (m) return `${m[1]}年 第${m[2]}季度`;
  }
  return value;
}

export function periodPlaceholder(mode: PeriodMode): string {
  if (mode === "date") return "YYYY-MM-DD";
  if (mode === "month") return "YYYY-MM";
  if (mode === "quarter") return "YYYY-Q1";
  return "YYYY";
}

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
