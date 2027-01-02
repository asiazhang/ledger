import { Text, View } from "nsh";
import { Checkbox, type DataTableColumn } from "nsh/base";
import { RowMoreMenu } from "../../components";
import { t, type TranslationKey } from "nsh/i18n";
import { formatAmount } from "../../money";
import type { Transaction, TransactionSearchSummary } from "../../types";
import {
  KIND_META,
  supportsRowDuplicate,
  supportsRowEdit,
  txFilterAccountId,
  txFilterMerchantId,
} from "../../state/coreDomain";
import { isFeatureClosed } from "../../state/featureToggles";
import {
  accountById,
  categoryPath,
  currencyByCode,
  merchantById,
  referenceVersion,
} from "../../state/referenceStore";
import { OverflowTooltipButton } from "./OverflowTooltipButton";

export const EMPTY_SUMMARY: TransactionSearchSummary = {
  income_net_cents: 0,
  expense_net_cents: 0,
  transfer_cents: 0,
  buy_cents: 0,
  sell_cents: 0,
};

export interface TableRow {
  select?: string;
  id: string;
  date: string;
  kind: string;
  amount: string;
  account: string;
  category: string;
  merchant: string;
  note: string;
}

export function txAccountLabel(tx: Transaction): string {
  const fromName = tx.account_id
    ? (accountById(tx.account_id)?.name ?? tx.account_id)
    : "多账户拆账";
  if (tx.kind === "transfer" && tx.to_account_id) {
    return `${fromName} → ${accountById(tx.to_account_id)?.name ?? tx.to_account_id}`;
  }
  if (tx.fundings.length > 1) {
    return `${fromName}等${tx.fundings.length}账户`;
  }
  return fromName;
}

export function shortTransferAccountLabel(name: string, isHidden = false): string {
  if (isHidden && /^无\([^)]+\)$/.test(name)) return "无";
  const chars = Array.from(name);
  return chars.length > 3 ? chars.slice(0, 3).join("") : name;
}

export function buildTransactionTableRows(
  rows: Transaction[],
  selectedIds: Set<string>,
): TableRow[] {
  referenceVersion();
  return rows.map((tx) => {
    const meta = KIND_META[tx.kind];
    const cur = currencyByCode(tx.currency_code);
    const accountText = txAccountLabel(tx);
    const catText = tx.category_id ? categoryPath(tx.category_id) || "—" : "—";
    const merchText = tx.merchant_id ? (merchantById(tx.merchant_id)?.name ?? "—") : "—";
    return {
      select: selectedIds.has(tx.id) ? "✓" : "",
      id: tx.id,
      date: tx.date,
      kind: t((meta?.labelKey ?? "transactions.kind.expense") as TranslationKey),
      amount: `${meta?.sign ?? ""}${formatAmount(tx.amount_cents, cur)}`,
      account: accountText,
      category: catText,
      merchant: merchText,
      note: tx.note ?? "—",
    };
  });
}

export interface TransactionRowActions {
  onOpenDetail: (tx: Transaction) => void;
  onOpenEdit: (tx: Transaction) => void;
  onOpenDuplicate: (tx: Transaction) => void;
  onOpenRefund: (tx: Transaction) => void;
  onOpenAddItem: (tx: Transaction) => void;
  onRequestDelete: (tx: Transaction) => void;
}

export interface TransactionRowMenuItem {
  testID: string;
  labelKey: TranslationKey;
  hintKey?: TranslationKey;
  disabled?: boolean;
  destructive?: boolean;
  onSelect: () => void;
}

export function buildTransactionRowMenuItems(
  tx: Transaction,
  actions: TransactionRowActions,
): { primary: TransactionRowMenuItem[]; danger: TransactionRowMenuItem } {
  const primary: TransactionRowMenuItem[] = [
    {
      testID: "tx-menu-detail",
      labelKey: "transactions.menu.detail",
      onSelect: () => actions.onOpenDetail(tx),
    },
  ];
  if (supportsRowEdit(tx)) {
    primary.push({
      testID: "tx-menu-edit",
      labelKey: "transactions.menu.edit",
      onSelect: () => actions.onOpenEdit(tx),
    });
  }
  if (supportsRowDuplicate(tx)) {
    primary.push({
      testID: "tx-menu-duplicate",
      labelKey: "transactions.menu.duplicate",
      onSelect: () => actions.onOpenDuplicate(tx),
    });
  }
  if (tx.kind === "expense" && tx.fundings.length === 0) {
    primary.push({
      testID: "tx-menu-refund",
      labelKey: "transactions.menu.refund",
      onSelect: () => actions.onOpenRefund(tx),
    });
  }
  if (tx.kind === "expense" && !isFeatureClosed("items")) {
    const alreadyItem = tx.source?.kind === "item";
    primary.push({
      testID: "tx-menu-add-item",
      labelKey: alreadyItem ? "transactions.menu.addItemAdded" : "transactions.menu.addItem",
      hintKey: alreadyItem ? "transactions.menu.addItemTakenHint" : undefined,
      disabled: alreadyItem,
      onSelect: () => {
        if (!alreadyItem) actions.onOpenAddItem(tx);
      },
    });
  }
  return {
    primary,
    danger: {
      testID: "tx-menu-delete",
      labelKey: "transactions.menu.delete",
      destructive: true,
      onSelect: () => actions.onRequestDelete(tx),
    },
  };
}

export interface TransactionColumnsOptions {
  rows: () => Transaction[];
  batchMode: () => boolean;
  selectedIds: () => Set<string>;
  onToggleSelectRow: (id: string) => void;
  onApplyAccountDrill: (accountId: string) => void;
  onApplyMerchantDrill: (merchantId: string) => void;
  rowActions: TransactionRowActions;
  openMoreRowId: () => string | null;
  onMoreMenuOpenChange: (txId: string, open: boolean) => void;
}

export function buildTransactionColumns(opts: TransactionColumnsOptions): DataTableColumn[] {
  const cols: DataTableColumn[] = [];
  if (opts.batchMode()) {
    cols.push({
      key: "select",
      title: "选",
      width: 44,
      align: "center",
      fixed: "left",
      renderCell: (cell) => {
        const tx = opts.rows()[cell.row];
        if (!tx) return <View />;
        const checked = opts.selectedIds().has(tx.id);
        return (
          <View class="flex-1 items-center justify-center">
            <Checkbox
              testID={`tx-select-row-${cell.row}`}
              checked={checked}
              accessibilityLabel={tx.date}
              class="w-5 h-5 items-center justify-center"
              indicatorClass="w-5 h-5 rounded-[4px] border border-input bg-background checked:border-primary checked:bg-primary items-center justify-center"
              indicator={
                <If when={checked}>
                  <Text class="text-[11px] font-bold text-primary-foreground">✓</Text>
                </If>
              }
              onChange={() => {
                const current = opts.rows()[cell.row];
                if (current) opts.onToggleSelectRow(current.id);
              }}
            />
          </View>
        );
      },
    });
  }
  cols.push(
    { key: "date", title: "日期", width: 96, fixed: "left", sortable: true },
    {
      key: "kind",
      title: "类型",
      width: 84,
      sortable: true,
      renderCell: (cell) => {
        const tx = opts.rows()[cell.row];
        const meta = tx ? KIND_META[tx.kind] : undefined;
        return (
          <View class="flex-1 flex-row items-center justify-start">
            <View
              class={`rounded-full border px-2 h-5 flex-row items-center justify-center shrink-0 ${
                meta?.badgeClass ?? "bg-muted border-border"
              }`}
            >
              <Text
                class={`text-[11px] font-medium whitespace-nowrap ${
                  meta?.textClass ?? "text-foreground"
                }`}
              >
                {cell.text}
              </Text>
            </View>
          </View>
        );
      },
    },
    {
      key: "amount",
      title: "金额",
      width: 108,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const tx = opts.rows()[cell.row];
        const meta = tx ? KIND_META[tx.kind] : undefined;
        return (
          <View class="flex-1 flex-row items-center justify-end">
            <Text
              class={`text-[12px] leading-[18px] font-medium tabular-nums whitespace-nowrap ${
                meta?.textClass ?? "text-foreground"
              }`}
            >
              {cell.text}
            </Text>
          </View>
        );
      },
    },
    {
      key: "account",
      title: "账户",
      width: 140,
      renderCell: (cell) => {
        const tx = opts.rows()[cell.row];
        if (!tx) return <View />;
        const fromId = tx.account_id;
        const fromAccount = fromId ? accountById(fromId) : undefined;
        const fromName = fromId ? (fromAccount?.name ?? fromId) : "多账户拆账";
        const isTransferTo = tx.kind === "transfer" && Boolean(tx.to_account_id);
        const toId = isTransferTo ? tx.to_account_id! : null;
        const toAccount = toId ? accountById(toId) : undefined;
        const toName = toId ? (toAccount?.name ?? toId) : null;
        const fromDisplay = isTransferTo
          ? shortTransferAccountLabel(fromName, fromAccount?.is_hidden)
          : fromName;
        const toDisplay =
          toName !== null ? shortTransferAccountLabel(toName, toAccount?.is_hidden) : null;
        const suffix = !isTransferTo && tx.fundings.length > 1 ? `等${tx.fundings.length}账户` : "";
        const fromActive = () => fromId !== null && txFilterAccountId() === fromId;
        const toActive = () => toId !== null && txFilterAccountId() === toId;
        return (
          <View class="flex-1 flex-row items-center justify-start gap-0.5 min-w-0 overflow-hidden">
            <If
              when={fromId !== null}
              else={
                <Text
                  class="text-[12px] leading-[18px] text-foreground truncate min-w-0"
                  style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                >
                  {fromDisplay}
                </Text>
              }
            >
              <OverflowTooltipButton
                testID={`tx-account-drill-${cell.row}`}
                tooltipTestID={`tx-account-tooltip-${cell.row}`}
                displayText={fromDisplay}
                fullText={fromName}
                active={fromActive}
                onPress={() => {
                  const current = opts.rows()[cell.row];
                  if (current?.account_id) opts.onApplyAccountDrill(current.account_id);
                }}
              />
            </If>
            <If when={toId !== null && toName !== null && toDisplay !== null}>
              <Text class="text-[11px] text-muted-foreground shrink-0">→</Text>
              <OverflowTooltipButton
                testID={`tx-to-account-drill-${cell.row}`}
                tooltipTestID={`tx-to-account-tooltip-${cell.row}`}
                displayText={toDisplay ?? ""}
                fullText={toName ?? ""}
                active={toActive}
                onPress={() => {
                  const current = opts.rows()[cell.row];
                  if (current?.kind === "transfer" && current.to_account_id) {
                    opts.onApplyAccountDrill(current.to_account_id);
                  }
                }}
              />
            </If>
            <If when={suffix.length > 0}>
              <Text class="text-[11px] text-muted-foreground shrink-0">{suffix}</Text>
            </If>
          </View>
        );
      },
    },
    { key: "category", title: "分类", width: 160 },
    {
      key: "merchant",
      title: t("transactions.columns.merchant"),
      width: 140,
      renderCell: (cell) => {
        const tx = opts.rows()[cell.row];
        if (!tx) return <View />;
        const mid = tx.merchant_id;
        const name = mid ? (merchantById(mid)?.name ?? "—") : "—";
        const active = () => mid !== null && txFilterMerchantId() === mid;
        return (
          <View class="flex-1 flex-row items-center justify-start min-w-0 overflow-hidden">
            <If
              when={mid !== null}
              else={
                <Text
                  class="text-[12px] leading-[18px] text-muted-foreground truncate min-w-0"
                  style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
                >
                  {name}
                </Text>
              }
            >
              <OverflowTooltipButton
                testID={`tx-merchant-drill-${cell.row}`}
                tooltipTestID={`tx-merchant-tooltip-${cell.row}`}
                displayText={name}
                fullText={name}
                active={active}
                onPress={() => {
                  const current = opts.rows()[cell.row];
                  if (current?.merchant_id) opts.onApplyMerchantDrill(current.merchant_id);
                }}
              />
            </If>
          </View>
        );
      },
    },
  );
  cols.push(
    { key: "note", title: "备注", width: 170, grow: 1 },
    {
      key: "actions",
      title: "",
      width: 48,
      align: "center",
      fixed: "right",
      renderCell: (cell) => {
        const tx = opts.rows()[cell.row];
        if (!tx) return <View />;
        return (
          <View class="flex-1 items-center justify-center">
            <RowMoreMenu
              open={() => opts.openMoreRowId() === tx.id}
              onOpenChange={(open) => {
                opts.onMoreMenuOpenChange(tx.id, open);
              }}
              triggerTestID={`tx-row-more-${cell.row}`}
              accessibilityLabel={t("transactions.menu.detail")}
              popupTestID="tx-context-menu"
              popupClass="w-44 rounded-[10px] border border-border bg-popover shadow-2xl p-1"
              items={() => {
                const current = opts.rows()[cell.row];
                if (!current) return [];
                const menuItems = buildTransactionRowMenuItems(current, opts.rowActions);
                return [
                  ...menuItems.primary.map((item) => ({
                    testID: item.testID,
                    label: t(item.labelKey),
                    hint: item.hintKey ? t(item.hintKey) : undefined,
                    disabled: item.disabled,
                    onSelect: item.onSelect,
                  })),
                  {
                    testID: menuItems.danger.testID,
                    label: t(menuItems.danger.labelKey),
                    danger: true,
                    separatorBefore: true,
                    onSelect: menuItems.danger.onSelect,
                  },
                ];
              }}
            />
          </View>
        );
      },
    },
  );
  return cols;
}
