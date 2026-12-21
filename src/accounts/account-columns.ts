import { h, type VNode } from "vue";
import { NButton, type DataTableColumns } from "naive-ui";
import { formatAmount } from "@ledger/money";
import { t } from "@ledger/i18n";
import type { AccountBalance, Currency } from "@ledger/types";
import AccountLink from "@/accounts/AccountLink.vue";
import { CREDIT_UTILIZATION_WARNING_PERCENT, listUtilizationPercent } from "@/accounts/credit-card";
import { compareBalanceRows } from "@/accounts/account-list-filter";
import { withInfoTipTitle } from "@/components/info-tip-title";
import { MOBILE_CELL_STYLE, MOBILE_SUB_STYLE, mobileSubLine } from "@/components/mobile-cells";
import { accessibleTextColor } from "@ledger/theme/accessible-color";

export { accessibleTextColor };
const CREDIT_CELL_STYLE = "display: flex; flex-direction: column; gap: 2px; align-items: flex-end;";
const CREDIT_SUB_STYLE = "font-size: 12px;";

const MOBILE_NAME_LINK_STYLE = "white-space: normal; text-align: left;";
const MOBILE_MORE_BUTTON_STYLE = { width: "48px", height: "48px", fontSize: "18px" };

export interface AccountColumnsDeps {
  isMobile: boolean;
  warningColor: string;
  subTextColor: string;
  surfaceColor: string;
  getCurrency: (code: string) => Currency | undefined;
  accountTypeLabel: (row: AccountBalance) => string;
  onOpenMenu: (e: MouseEvent, row: AccountBalance) => void;
  renderGoalTag?: (row: AccountBalance) => VNode | null;
}

export function buildAccountColumns(deps: AccountColumnsDeps): DataTableColumns<AccountBalance> {
  const {
    isMobile,
    warningColor,
    subTextColor,
    surfaceColor,
    getCurrency,
    accountTypeLabel,
    onOpenMenu,
    renderGoalTag,
  } = deps;
  const subColor = accessibleTextColor(subTextColor, surfaceColor);
  const warningTextColor = accessibleTextColor(warningColor, surfaceColor);

  const balanceColumnTitle = () =>
    withInfoTipTitle(t("accounts.list.colBalance"), {
      text: t("accounts.credit.utilizationTip", {
        percent: CREDIT_UTILIZATION_WARNING_PERCENT,
      }),
      ariaLabel: t("accounts.credit.utilizationTipAria"),
      testId: "credit-utilization",
    });

  const renderBalanceCell = (row: AccountBalance) => {
    const text = formatAmount(row.balance_cents, getCurrency(row.account.currency_code));
    const percent = listUtilizationPercent(row.account, row.balance_cents);
    if (percent === null) return text;
    const warning = percent >= CREDIT_UTILIZATION_WARNING_PERCENT;
    return h("div", { style: CREDIT_CELL_STYLE, class: "tabular-nums" }, [
      h("div", {}, text),
      h(
        "div",
        {
          style: warning
            ? `${CREDIT_SUB_STYLE} color: ${warningTextColor};`
            : `${CREDIT_SUB_STYLE} color: ${subColor};`,
        },
        t("accounts.credit.usedPercent", { percent }),
      ),
    ]);
  };

  const actionsColumn: DataTableColumns<AccountBalance>[number] = {
    title: t("accounts.list.colActions"),
    key: "actions",
    width: 64,
    render: (row) =>
      h(
        NButton,
        {
          size: "tiny",
          quaternary: true,
          "aria-label": t("accounts.list.moreActions"),
          style: isMobile ? MOBILE_MORE_BUTTON_STYLE : undefined,
          onClick: (e: MouseEvent) => onOpenMenu(e, row),
        },
        () => "⋯",
      ),
  };

  if (isMobile) {
    return [
      {
        title: t("accounts.list.colName"),
        key: "account.name",
        render: (row) => {
          const children: VNode[] = [
            h(AccountLink, {
              accountId: row.account.id,
              style: MOBILE_NAME_LINK_STYLE,
            }),
            h(
              "div",
              { style: `${MOBILE_SUB_STYLE} opacity: 1; color: ${subColor};` },
              mobileSubLine(accountTypeLabel(row), row.account.currency_code),
            ),
          ];
          const tag = renderGoalTag?.(row);
          if (tag) children.push(tag);
          return h("div", { style: MOBILE_CELL_STYLE }, children);
        },
      },
      {
        title: balanceColumnTitle,
        key: "balance_cents",
        width: 110,
        align: "right",
        className: "tabular-nums",
        sorter: compareBalanceRows,
        render: renderBalanceCell,
      },
      actionsColumn,
    ];
  }

  return [
    {
      title: t("accounts.list.colName"),
      key: "account.name",
      render: (row) => {
        const tag = renderGoalTag?.(row);
        return tag
          ? h("span", { style: "display: inline-flex; gap: 6px; align-items: center;" }, [
              h(AccountLink, { accountId: row.account.id }),
              tag,
            ])
          : h(AccountLink, { accountId: row.account.id });
      },
    },
    {
      title: t("accounts.list.colType"),
      key: "account.type",
      render: accountTypeLabel,
    },
    { title: t("accounts.list.colCurrency"), key: "account.currency_code" },
    {
      title: balanceColumnTitle,
      key: "balance_cents",
      width: 180,
      align: "right",
      className: "tabular-nums",
      sorter: compareBalanceRows,
      render: renderBalanceCell,
    },
    actionsColumn,
  ];
}
