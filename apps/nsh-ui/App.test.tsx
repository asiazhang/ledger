import { expect, open, test } from "nsh/test";
import {
  LedgerAccounts,
  LedgerEncryption,
  LedgerRuntime,
  LedgerScheduled,
  callNative,
  createCancelToken,
  createLatestWins,
  normalizeNativeError,
} from "./api";
import { parseManualPeriod, msToIsoDate, isoDateToMs } from "./dateUtils";
import { errorCodeOf, errorMessage } from "./errors";
import { setLocale, t } from "./i18n";
import {
  AMOUNT_PRIVACY_MASK,
  amountPrivacyEnabled,
  centsToInputText,
  formatAmount,
  formatCentsDisplay,
  formatCentsFixed,
  parseYuanToCents,
} from "./money";
import {
  closeTopOverlay,
  createOverlayToken,
  hasOpenOverlay,
  openOverlayNames,
  resetOverlays,
} from "./overlayRegistry";

test("renders shell, toggles theme reactively, toggles locale, and confirms nshm async bridge", async () => {
  setLocale("zh-CN");
  const app = await open("./App.tsx");
  expect(app.texts()).toContain("Ledger");
  expect(app.texts()).toContain("概览");
  expect(app.texts()).toContain("¥128.5");
  expect(app.texts()).toContain("ledger-native@0.1.0");
  await app.waitFor("text:pong:ready");
  expect(app.texts()).toContain("pong:ready");

  expect(app.texts()).toContain("Dark");
  await app.press("text:Dark");
  expect(app.texts()).toContain("Light");

  await app.press("text:English");
  expect(app.texts()).toContain("Overview");
  await app.press("text:中文");
  expect(app.texts()).toContain("概览");
});

test("i18n and error code mapping resolve shared locale messages", () => {
  setLocale("zh-CN");
  expect(t("common.nav.transactions")).toBe("交易");
  expect(errorCodeOf({ code: "loan.not-found", params: ["L-1"] })).toBe("loan.not-found");
  expect(errorMessage({ code: "loan.not-found", params: ["L-1"] })).toBe("贷款不存在: L-1");

  setLocale("en-US");
  expect(t("common.nav.transactions")).toBe("Transactions");
  expect(errorMessage({ code: "loan.not-found", params: ["L-1"] })).toBe(
    "Loan does not exist: L-1",
  );

  expect(errorMessage({ code: "loan.not-found", params: [] })).toBe("[object Object]");
  expect(errorMessage({ code: "loan.not-found", params: [], message: "fallback" })).toBe(
    "fallback",
  );
  setLocale("zh-CN");
});

test("money utilities preserve integer cents semantics and privacy mask", () => {
  setLocale("zh-CN");
  amountPrivacyEnabled.set(false);
  expect(formatCentsDisplay(12800)).toBe("¥128");
  expect(formatCentsDisplay(1234500)).toBe("¥1,2345");
  expect(formatCentsFixed(12850)).toBe("¥128.50");
  expect(formatCentsFixed(1234567)).toBe("¥1,2345.67");
  expect(formatCentsFixed(1234567, "¥", "en-US")).toBe("¥12,345.67");
  expect(centsToInputText(12805)).toBe("128.05");
  expect(parseYuanToCents("¥1,234.56")).toEqual({ ok: true, cents: 123456 });
  expect(parseYuanToCents("1.234").ok).toBe(false);
  expect(
    formatAmount(1234567, {
      code: "CNY",
      name: "人民币",
      symbol: "¥",
      decimal_places: 2,
    }),
  ).toBe("¥1,2345.67");

  amountPrivacyEnabled.set(true);
  expect(
    formatAmount(1234567, {
      code: "CNY",
      name: "人民币",
      symbol: "¥",
      decimal_places: 2,
    }),
  ).toBe(AMOUNT_PRIVACY_MASK);
  expect(formatCentsDisplay(12800)).toBe(AMOUNT_PRIVACY_MASK);
  expect(formatCentsFixed(12850)).toBe(AMOUNT_PRIVACY_MASK);
  amountPrivacyEnabled.set(false);
});

test("dateUtils parses valid and invalid periods", () => {
  expect(parseManualPeriod("date", "2026-12-26")).toEqual({ ok: true, value: "2026-12-26" });
  expect(parseManualPeriod("date", "2026-02-30").ok).toBe(false);
  expect(parseManualPeriod("month", "2026-7")).toEqual({ ok: true, value: "2026-07" });
  expect(parseManualPeriod("quarter", "2026q3")).toEqual({ ok: true, value: "2026-Q3" });
  expect(parseManualPeriod("year", "2026")).toEqual({ ok: true, value: "2026" });
  expect(msToIsoDate(isoDateToMs("2026-12-26"))).toBe("2026-12-26");
});

test("overlayRegistry tracks stack order and top close", () => {
  resetOverlays();
  let closed = "";
  const modal = createOverlayToken("modal", () => {
    closed = "modal";
    modal.set(false);
    return true;
  });
  const pop = createOverlayToken("popover", () => {
    closed = "popover";
    pop.set(false);
    return true;
  });
  expect(hasOpenOverlay()).toBe(false);
  modal.set(true);
  pop.set(true);
  expect(hasOpenOverlay()).toBe(true);
  expect(openOverlayNames()).toEqual(["modal", "popover"]);
  expect(closeTopOverlay()).toBe(true);
  expect(closed).toBe("popover");
  expect(openOverlayNames()).toEqual(["modal"]);
  resetOverlays();
  expect(hasOpenOverlay()).toBe(false);
});

test("nshm api layer supports latest-wins, cancellation, and coded AppError mapping", async () => {
  const cancel = createCancelToken();
  expect(cancel.cancelled()).toBe(false);
  cancel.cancel();
  expect(cancel.cancelled()).toBe(true);

  const lw = createLatestWins();
  let resolveFirst!: (value: string) => void;
  let resolveSecond!: (value: string) => void;
  const firstPromise = lw.run(
    () =>
      new Promise<string>((resolve) => {
        resolveFirst = resolve;
      }),
  );
  const secondPromise = lw.run(
    () =>
      new Promise<string>((resolve) => {
        resolveSecond = resolve;
      }),
  );
  resolveSecond("second");
  resolveFirst("first");
  const [first, second] = await Promise.all([firstPromise, secondPromise]);
  expect(first).toEqual({ stale: true });
  expect(second).toEqual({ stale: false, value: "second" });

  setLocale("zh-CN");
  const unbooted = await callNative(() => LedgerAccounts.listAccounts());
  expect(unbooted.ok).toBe(false);
  if (!unbooted.ok) {
    expect(unbooted.error.code).toBe("runtime.not-initialized");
    expect(unbooted.error.message).toBe("原生后端尚未初始化，请先调用 bootstrap");
  }
  const supportUnbooted = await callNative(() => LedgerEncryption.getRememberPassphraseSupport());
  expect(supportUnbooted.ok).toBe(false);
  const autoExecUnbooted = await callNative(async () =>
    LedgerScheduled.setAutoExecutionEnabled(false),
  );
  expect(autoExecUnbooted.ok).toBe(false);
  const autoUpdateUnbooted = await callNative(async () =>
    LedgerRuntime.setAutoUpdateEnabled(false),
  );
  expect(autoUpdateUnbooted.ok).toBe(false);

  setLocale("en-US");
  const normalized = normalizeNativeError({ code: "runtime.not-initialized", message: "fallback" });
  expect(normalized.code).toBe("runtime.not-initialized");
  expect(normalized.message).toBe("Native backend is not initialized; call bootstrap first");
  setLocale("zh-CN");
  expect(typeof LedgerRuntime.appBuildInfo()).toBe("object");
});
