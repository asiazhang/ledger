import {
  ArchiveOutline,
  ArrowUndoOutline,
  CreateOutline,
  InformationCircleOutline,
  ListOutline,
  SwapHorizontalOutline,
  TrashOutline,
} from "@vicons/ionicons5";
import type { DropdownOption } from "naive-ui";
import { t } from "@ledger/i18n";
import { errorOptionProps, renderRowMenuIcon } from "@/components/row-menu-common";
import { isInvestmentAccount } from "@/accounts/account-drilldown";

export interface AccountRowMenuOpts {
  errorColor?: string;
  accountType?: string;
  isCredit?: boolean;
}

function viewOption(accountType?: string): DropdownOption {
  return {
    label:
      accountType !== undefined && isInvestmentAccount({ type: accountType })
        ? t("accounts.menu.viewInvestmentDetail")
        : t("accounts.menu.viewTransactions"),
    key: "view",
    icon: renderRowMenuIcon(ListOutline),
  };
}

function creditProfileOption(opts: AccountRowMenuOpts): DropdownOption[] {
  return opts.isCredit
    ? [
        {
          label: t("accounts.menu.viewCreditProfile"),
          key: "view-profile",
          icon: renderRowMenuIcon(InformationCircleOutline),
        },
      ]
    : [];
}

export function buildAccountRowMenuOptions(opts: AccountRowMenuOpts = {}): DropdownOption[] {
  return [
    viewOption(opts.accountType),
    ...creditProfileOption(opts),
    { label: t("accounts.menu.edit"), key: "edit", icon: renderRowMenuIcon(CreateOutline) },
    {
      label: t("accounts.menu.adjustBalance"),
      key: "adjust-balance",
      icon: renderRowMenuIcon(SwapHorizontalOutline),
    },
    {
      label: t("accounts.menu.archive"),
      key: "archive",
      icon: renderRowMenuIcon(ArchiveOutline),
    },
    { type: "divider", key: "menu-divider" },
    {
      label: t("accounts.menu.delete"),
      key: "delete",
      icon: renderRowMenuIcon(TrashOutline),
      ...errorOptionProps(opts.errorColor),
    },
  ];
}

export function buildArchivedAccountRowMenuOptions(
  opts: AccountRowMenuOpts = {},
): DropdownOption[] {
  return [
    viewOption(opts.accountType),
    ...creditProfileOption(opts),
    {
      label: t("accounts.menu.restore"),
      key: "restore",
      icon: renderRowMenuIcon(ArrowUndoOutline),
    },
    { type: "divider", key: "menu-divider" },
    {
      label: t("accounts.menu.delete"),
      key: "delete",
      icon: renderRowMenuIcon(TrashOutline),
      ...errorOptionProps(opts.errorColor),
    },
  ];
}
