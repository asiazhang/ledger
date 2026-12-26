import {
  isSubsequence,
  matchLabel,
  pinyinInitials,
} from "../../../../packages/utils/src/pinyin-filter";

export { isSubsequence, matchLabel, pinyinInitials };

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
  const initials = pinyinInitials(label);
  const lower = label.toLowerCase();
  const kwLower = (extraKeywords ?? []).map((k) => k.toLowerCase());
  return terms.every((term) => {
    const t = term.toLowerCase();
    return (
      lower.includes(t) ||
      isSubsequence(t, initials) ||
      kwLower.some((kw) => kw.includes(t) || isSubsequence(t, kw))
    );
  });
}
