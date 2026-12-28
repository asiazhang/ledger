import { signal } from "nsh";
import zhCN from "../../../packages/i18n/src/locales/zh-CN/index";
import enUS from "../../../packages/i18n/src/locales/en-US/index";

export type Locale = "zh-CN" | "en-US";
export type LocaleSetting = Locale | "system";
export type MessageParams = Record<string, unknown> | readonly unknown[];

interface MessageTree {
  [key: string]: string | MessageTree;
}

const SOURCE_LOCALE: Locale = "zh-CN";

const LOCALE_MESSAGES: Record<Locale, MessageTree> = {
  "zh-CN": zhCN as MessageTree,
  "en-US": enUS as MessageTree,
};

export const currentLocale = signal<Locale>(SOURCE_LOCALE);

export function setLocale(locale: Locale): void {
  currentLocale.set(locale);
}

function lookupPath(tree: MessageTree, key: string): string | undefined {
  const segments = key.split(".");
  let node: string | MessageTree | undefined = tree;
  for (const segment of segments) {
    if (node === null || typeof node !== "object") return undefined;
    node = node[segment];
  }
  return typeof node === "string" ? node : undefined;
}

export function rawMessage(key: string, locale: Locale = currentLocale()): string | undefined {
  return lookupPath(LOCALE_MESSAGES[locale], key);
}

export function hasMessageKey(key: string, locale: Locale = currentLocale()): boolean {
  return rawMessage(key, locale) !== undefined;
}

function interpolate(template: string, params?: MessageParams): string {
  if (params === undefined) return template;
  if (Array.isArray(params)) {
    return template.replace(/\{(\d+)\}/g, (match, indexText: string) => {
      const idx = Number(indexText);
      const value = params[idx];
      return value === undefined ? match : String(value);
    });
  }
  const record = params as Record<string, unknown>;
  return template.replace(/\{([^}]+)\}/g, (match, name: string) => {
    if (!(name in record)) return match;
    const value = record[name];
    return value === undefined ? match : String(value);
  });
}

export function t(key: string, params?: MessageParams, locale: Locale = currentLocale()): string {
  const template = rawMessage(key, locale) ?? rawMessage(key, SOURCE_LOCALE);
  if (template === undefined) return key;
  return interpolate(template, params);
}
