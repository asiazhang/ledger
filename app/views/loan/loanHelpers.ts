import { effect, keymap, platform } from "nsh";
import { t } from "nsh/i18n";
import { openOverlayNames } from "../../overlayRegistry";
import { accountById, currencyByCode } from "../../state/referenceStore";
import type { Currency, Loan, ReconcileAnomalyCode } from "../../types";

export function formatRatePercent(bps: number): string {
  return `${(bps / 100).toFixed(2)}%`;
}

export function percentTextToBps(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const num = Number(trimmed);
  if (!Number.isFinite(num) || num < 0 || num > 100) return null;
  return Math.round(num * 100);
}

export function repaymentProgressPercent(
  initialPrincipalCents: number,
  remainingPrincipalCents: number,
): number {
  if (initialPrincipalCents <= 0) return 0;
  const repaid = Math.max(0, initialPrincipalCents - remainingPrincipalCents);
  return Math.min(100, Math.round((repaid / initialPrincipalCents) * 100));
}

export function loanCurrencyCode(loan: Loan | undefined): string | undefined {
  if (!loan) return undefined;
  return accountById(loan.debt_account_id)?.currency_code;
}

export function loanCurrency(loan: Loan | undefined): Currency | undefined {
  const code = loanCurrencyCode(loan);
  return code ? currencyByCode(code) : undefined;
}

export function missingLegCodes(
  codes: readonly ReconcileAnomalyCode[] | undefined,
): ReconcileAnomalyCode[] {
  return (codes ?? []).filter(
    (c) => c === "missing_transfer" || c === "missing_interest" || c === "missing_fee",
  );
}

export function hasMissingLeg(codes: readonly ReconcileAnomalyCode[] | undefined): boolean {
  return missingLegCodes(codes).length > 0;
}

export function revokeResidualLabel(codes: readonly ReconcileAnomalyCode[] | undefined): string {
  const missing = missingLegCodes(codes).map((c) => t(`loans.anomaly.${c}`));
  if (missing.length === 0) return t("loans.actions.revokeResidual");
  return t("loans.reconciliation.revokeResidualFor", { reason: missing.join(" / ") });
}

export function modalSubmitShortcutHint(): string {
  try {
    return keymap.label("mod+enter");
  } catch {
    return "Ctrl+Enter";
  }
}

export function bindLoanModalSubmit(
  dialogName: string,
  open: () => boolean,
  onSubmit: () => void,
): void {
  effect(() => {
    if (!platform.desktop || !open()) return;
    const unbind = keymap.bind(
      "mod+enter",
      () => {
        const stack = openOverlayNames();
        if (stack[stack.length - 1] !== `dialog:${dialogName}`) return;
        onSubmit();
      },
      { overFocused: true, when: "always" },
    );
    return () => {
      unbind();
    };
  });
}
