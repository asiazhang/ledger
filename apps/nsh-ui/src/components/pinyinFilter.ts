import { NativeBridge } from "../api";

const initialsCache = new Map<string, string>();
const initialGroupsCache = new Map<string, string[]>();

export function pinyinInitials(text: string): string {
  const cached = initialsCache.get(text);
  if (cached !== undefined) return cached;

  const out = NativeBridge.pinyinInitials(text);
  initialsCache.set(text, out);
  return out;
}

function pinyinInitialGroups(text: string): string[] {
  const cached = initialGroupsCache.get(text);
  if (cached !== undefined) return cached;

  const out = NativeBridge.pinyinInitialGroups(text);
  initialGroupsCache.set(text, out);
  return out;
}

export function isSubsequence(pattern: string, target: string): boolean {
  const targetChars = [...target.toLowerCase()];
  let cursor = 0;
  for (const p of pattern.toLowerCase()) {
    let found = false;
    while (cursor < targetChars.length) {
      if (targetChars[cursor] === p) {
        found = true;
        cursor++;
        break;
      }
      cursor++;
    }
    if (!found) return false;
  }
  return true;
}

function isSubsequenceInGroups(pattern: string, groups: readonly string[]): boolean {
  let cursor = 0;
  for (const p of pattern.toLowerCase()) {
    let found = false;
    while (cursor < groups.length) {
      if (groups[cursor].includes(p)) {
        found = true;
        cursor++;
        break;
      }
      cursor++;
    }
    if (!found) return false;
  }
  return true;
}

function termMatchesText(term: string, text: string): boolean {
  return (
    text.toLowerCase().includes(term.toLowerCase()) ||
    isSubsequenceInGroups(term, pinyinInitialGroups(text))
  );
}

export function matchLabel(pattern: string, label: string): boolean {
  return pattern
    .split(/\s+/)
    .filter(Boolean)
    .every((term) => termMatchesText(term, label));
}

export interface PinyinOption {
  value: string;
  title: string;
  group?: string;
  disabled?: boolean;
  keywords?: string[];
}

export function matchPinyinLabel(
  pattern: string,
  label: string,
  extraKeywords?: readonly string[],
): boolean {
  const terms = pattern.split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const groups = pinyinInitialGroups(label);
  const lower = label.toLowerCase();
  const kwLower = (extraKeywords ?? []).map((k) => k.toLowerCase());
  return terms.every((term) => {
    const t = term.toLowerCase();
    return (
      lower.includes(t) || isSubsequenceInGroups(t, groups) || kwLower.some((kw) => kw.includes(t))
    );
  });
}
