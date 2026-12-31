import { t, type TranslationKey } from "nsh/i18n";

const UNTRANSLATED_SYSTEM_ERROR_CODES = new Set(["db.error", "parse.error", "io.error"]);

const tDynamic = t as (
  key: string,
  options?: { locale?: string; [name: string]: unknown },
) => string;

function extractCode(e: unknown): { code: string; params: string[] } | null {
  if (typeof e !== "object" || e === null) return null;
  const code = (e as { code?: unknown }).code;
  if (typeof code !== "string" || !code) return null;
  const raw = (e as { params?: unknown }).params;
  const params = Array.isArray(raw) ? raw.filter((p): p is string => typeof p === "string") : [];
  return { code, params };
}

export function errorCodeOf(e: unknown): string | null {
  return extractCode(e)?.code ?? null;
}

export function errorMessage(e: unknown): string {
  const coded = extractCode(e);
  if (coded && !UNTRANSLATED_SYSTEM_ERROR_CODES.has(coded.code)) {
    const key = `errors.${coded.code}` as TranslationKey;
    const params: Record<string, unknown> = {};
    coded.params.forEach((value, index) => {
      params[String(index)] = value;
    });
    const resolvedIn = (tag: string): boolean => {
      const probe = tDynamic(key, { ...params, locale: tag });
      return probe !== `${tag}.${key}` && !probe.includes("%{");
    };
    if (resolvedIn("zh-Hans") && resolvedIn("en")) {
      return tDynamic(key, params);
    }
  }
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  if (typeof e === "object" && e !== null && "message" in e) {
    const message = (e as { message: unknown }).message;
    if (typeof message === "string" && message) return message;
  }
  return String(e);
}
