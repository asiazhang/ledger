// Mirrors packages/utils/src/pinyin-filter.ts semantics:
// multi-term AND, case-insensitive substring OR pinyin-initials subsequence.
// Prototype note: uses a compact static dictionary because this sandbox has no
// node_modules; production can bundle `pinyin-pro` (pure JS, no DOM) or compute
// initials in Rust via nshm/API.

const INITIALS_DICT: Record<string, string> = {
  "餐饮美食": "cyms",
  "外卖早餐": "wmzc",
  "咖啡茶饮": "kfcy",
  "交通出行": "jtcx",
  "地铁公交": "dtgj",
  "打车网约": "dcwy",
  "居家日常": "jjrc",
  "水电燃气": "sdrq",
  "日用百货": "rybh",
  "数码电子": "smdz",
  "医疗健康": "yljk",
  "娱乐休闲": "ylxx",
  "工资收入": "gzsr",
  "奖金分红": "jjfh",
  "理财收益": "lcsy",
  "房租物业": "fzwy",
  "服饰鞋包": "fsxb",
  "学习教育": "xxjy",
  "人情往来": "rqwl",
  "旅行度假": "lxdj",
  "食品生鲜": "spsx",
  "保险缴费": "bxjf",
};

export function pinyinInitials(text: string): string {
  const known = INITIALS_DICT[text];
  if (known !== undefined) return known;
  let out = "";
  for (const ch of text) {
    if (/[a-z0-9]/i.test(ch)) out += ch.toLowerCase();
  }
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

export function matchPinyinLabel(pattern: string, label: string, extraKeywords?: string[]): boolean {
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

export interface CategoryOption {
  value: string;
  title: string;
  group?: string;
  disabled?: boolean;
  keywords?: string[];
}

export const SAMPLE_CATEGORIES: CategoryOption[] = [
  { value: "food", title: "餐饮美食", group: "支出", keywords: ["cyms", "dining", "food"] },
  { value: "breakfast", title: "外卖早餐", group: "支出", keywords: ["wmzc", "takeout"] },
  { value: "coffee", title: "咖啡茶饮", group: "支出", keywords: ["kfcy", "coffee", "tea"] },
  { value: "groceries", title: "食品生鲜", group: "支出", keywords: ["spsx", "supermarket"] },
  { value: "transit", title: "地铁公交", group: "出行", keywords: ["dtgj", "subway", "bus"] },
  { value: "taxi", title: "打车网约", group: "出行", keywords: ["dcwy", "uber", "didi"] },
  { value: "travel", title: "旅行度假", group: "出行", keywords: ["lxdj", "trip"] },
  { value: "rent", title: "房租物业", group: "居家", keywords: ["fzwy", "rent"] },
  { value: "utilities", title: "水电燃气", group: "居家", keywords: ["sdrq", "bills"] },
  { value: "daily", title: "日用百货", group: "居家", keywords: ["rybh"] },
  { value: "digital", title: "数码电子", group: "消费", keywords: ["smdz", "tech"] },
  { value: "clothes", title: "服饰鞋包", group: "消费", keywords: ["fsxb"] },
  { value: "health", title: "医疗健康", group: "保障", keywords: ["yljk", "medical"] },
  { value: "insurance", title: "保险缴费", group: "保障", disabled: true, keywords: ["bxjf"] },
  { value: "salary", title: "工资收入", group: "收入", keywords: ["gzsr", "salary"] },
  { value: "bonus", title: "奖金分红", group: "收入", keywords: ["jjfh", "bonus"] },
  { value: "invest", title: "理财收益", group: "收入", keywords: ["lcsy", "return"] },
];
