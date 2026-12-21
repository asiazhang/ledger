export interface MonthRange {
  year: number;
  monthKey: string;
  from: string;
  to: string;
  dateFrom: string;
  dateTo: string;
}

export function monthRangeFor(date: Date): MonthRange {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const monthKey = `${year}-${String(month).padStart(2, "0")}`;
  const lastDay = new Date(year, month, 0).getDate();
  const from = `${monthKey}-01`;
  const to = `${monthKey}-${String(lastDay).padStart(2, "0")}`;
  return { year, monthKey, from, to, dateFrom: from, dateTo: to };
}

export function monthRangeOffset(offsetMonths: number, now: Date = new Date()): MonthRange {
  return monthRangeFor(new Date(now.getFullYear(), now.getMonth() + offsetMonths, 1));
}
