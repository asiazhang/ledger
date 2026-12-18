export function parseCalcTerms(value: string): Record<string, number> {
  const trimmed = value.trim();
  if (!trimmed.startsWith("calc(") || !trimmed.endsWith(")")) {
    throw new Error(`期望 calc() 表达式，收到「${value}」`);
  }
  const inner = trimmed.slice("calc(".length, -1);
  const normalized = inner.replace(/\s*-\s*/g, "+-").replace(/\s*\+\s*/g, "+");
  const terms: Record<string, number> = {};
  for (const part of normalized.split("+").filter((p) => p.trim() !== "")) {
    const m = /^([+-]?[0-9]*\.?[0-9]+)([a-z%]+)$/i.exec(part.trim());
    if (!m) throw new Error(`无法解析 calc 项「${part}」（原值「${value}」）`);
    const unit = m[2].toLowerCase();
    terms[unit] = (terms[unit] ?? 0) + Number.parseFloat(m[1]);
  }
  return terms;
}

export interface RepeatMinmax {
  repeat: number;
  min: string;
  max: string;
}

export function parseRepeatMinmax(value: string): RepeatMinmax {
  const m =
    /^repeat\(\s*(\d+)\s*,\s*minmax\(\s*([0-9]*\.?[0-9]+)([a-z%]*)\s*,\s*(.+?)\s*\)\s*\)$/i.exec(
      value.trim(),
    );
  if (!m) throw new Error(`无法解析 repeat/minmax「${value}」`);
  const minValue = Number.parseFloat(m[2]);
  return {
    repeat: Number.parseInt(m[1], 10),
    min: minValue === 0 ? "0" : `${minValue}${m[3].toLowerCase()}`,
    max: m[4].trim(),
  };
}
