import {
  ArchiveOutline,
  ArrowUndoOutline,
  CreateOutline,
  ListOutline,
  SwapHorizontalOutline,
  TrashOutline,
} from "@vicons/ionicons5";
import type { DropdownOption } from "naive-ui";
import { t } from "@ledger/i18n";
import { errorOptionProps, renderRowMenuIcon } from "@/components/row-menu-common";

export interface AccountRowMenuOpts {
  errorColor?: string;
  accountType?: string;
}

function viewOption(accountType?: string): DropdownOption {
  return {
    label:
      accountType === "investment"
        ? t("accounts.menu.viewInvestmentDetail")
        : t("accounts.menu.viewTransactions"),
    key: "view",
    icon: renderRowMenuIcon(ListOutline),
  };
}

export function buildAccountRowMenuOptions(opts: AccountRowMenuOpts = {}): DropdownOption[] {
  return [
    viewOption(opts.accountType),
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
