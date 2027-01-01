import { Scroll, Text, View } from "nsh";
import { Button, Checkbox, Menu, MenuItem, MenuSeparator } from "nsh/base";
import { t, type TranslationKey } from "nsh/i18n";
import { formatAmount } from "../../money";
import type { Transaction } from "../../types";
import { KIND_META, supportsRowDuplicate, supportsRowEdit } from "../../state/coreDomain";
import {
  categoryPath,
  currencyByCode,
  merchantById,
  referenceVersion,
} from "../../state/referenceStore";
import { txAccountLabel } from "./transactionsTable";
import type { EditableKind } from "./TransactionModal";

export interface TransactionsMobileListProps {
  rows: () => Transaction[];
  loading: () => boolean;
  hasFilters: () => boolean;
  batchMode: () => boolean;
  selectedIds: () => Set<string>;
  mobileMenuRowId: () => string | null;
  onMobileMenuOpenChange: (rowId: string, open: boolean) => void;
  onToggleSelectRow: (id: string) => void;
  onActivateRow: (tx: Transaction) => void;
  onResetFilters: () => void;
  onOpenCreate: (kind: EditableKind) => void;
  onOpenDetail: (tx: Transaction) => void;
  onOpenEdit: (tx: Transaction) => void;
  onOpenDuplicate: (tx: Transaction) => void;
  onOpenRefund: (tx: Transaction) => void;
  onRequestDelete: (tx: Transaction) => void;
}

export function TransactionsMobileList(props: TransactionsMobileListProps) {
  return (
    <View testID="tx-mobile-list" class="flex-1 min-h-0">
      <If
        when={props.loading() && props.rows().length === 0}
        else={
          <If
            when={props.rows().length > 0}
            else={
              <View class="flex-1 py-14 items-center justify-center gap-3 px-4">
                <Text class="text-[13px] text-muted-foreground text-center">
                  {props.hasFilters()
                    ? t("transactions.list.emptyFiltered")
                    : t("transactions.list.empty")}
                </Text>
                <Button
                  class="h-12 px-5 rounded-[8px] bg-primary items-center justify-center"
                  onPress={() => {
                    if (props.hasFilters()) props.onResetFilters();
                    else props.onOpenCreate("expense");
                  }}
                >
                  <Text class="text-[13px] font-medium text-primary-foreground">
                    {props.hasFilters()
                      ? t("transactions.filter.clear")
                      : t("transactions.create.button")}
                  </Text>
                </Button>
              </View>
            }
          >
            <Scroll class="flex-1 min-h-0">
              <View class="pb-20">
                <Each of={props.rows()} key={(tx) => tx.id}>
                  {(tx, idx) => {
                    const meta = () => KIND_META[tx().kind];
                    const cur = () => currencyByCode(tx().currency_code);
                    const checked = () => props.selectedIds().has(tx().id);
                    const titleText = () => {
                      referenceVersion();
                      const curTx = tx();
                      const cat = curTx.category_id ? categoryPath(curTx.category_id) : "";
                      const merch = curTx.merchant_id
                        ? (merchantById(curTx.merchant_id)?.name ?? "")
                        : "";
                      return (
                        cat ||
                        merch ||
                        curTx.note ||
                        t((meta()?.labelKey ?? "transactions.kind.expense") as TranslationKey)
                      );
                    };
                    const subtitleText = () => {
                      referenceVersion();
                      const parts = [tx().date, txAccountLabel(tx())];
                      if (tx().note && tx().note !== titleText()) parts.push(tx().note!);
                      return parts.join(" · ");
                    };
                    return (
                      <View
                        testID={`tx-mobile-card-${idx()}`}
                        class={`flex-row items-center gap-1.5 pl-3 pr-1 py-2 border-b border-border/50 ${
                          checked() ? "bg-primary/10" : "bg-card"
                        }`}
                      >
                        <If when={props.batchMode()}>
                          <Checkbox
                            testID={`tx-select-row-${idx()}`}
                            checked={checked()}
                            accessibilityLabel={titleText()}
                            class="w-12 h-12 rounded-[8px] items-center justify-center shrink-0"
                            indicatorClass="w-5 h-5 rounded-[4px] border border-input bg-background checked:border-primary checked:bg-primary items-center justify-center"
                            indicator={
                              <If when={checked()}>
                                <Text class="text-[11px] font-bold text-primary-foreground">✓</Text>
                              </If>
                            }
                            onChange={() => {
                              props.onToggleSelectRow(tx().id);
                            }}
                          />
                        </If>

                        <Button
                          testID={`tx-mobile-card-main-${idx()}`}
                          class="flex-1 min-w-0 py-1.5 flex-col items-stretch justify-center gap-1 active:bg-accent/40 rounded-[6px] px-1"
                          onPress={() => {
                            props.onActivateRow(tx());
                          }}
                        >
                          <View class="flex-row items-center justify-between gap-2 w-full">
                            <View class="flex-row items-center gap-1.5 min-w-0 flex-1">
                              <View
                                class={`rounded-full border px-2 h-5 flex-row items-center justify-center shrink-0 ${
                                  meta()?.badgeClass ?? "bg-muted border-border"
                                }`}
                              >
                                <Text
                                  class={`text-[10px] font-medium whitespace-nowrap ${
                                    meta()?.textClass ?? "text-foreground"
                                  }`}
                                >
                                  {t(
                                    (meta()?.labelKey ??
                                      "transactions.kind.expense") as TranslationKey,
                                  )}
                                </Text>
                              </View>
                              <Text class="text-[13px] font-medium text-foreground truncate flex-1">
                                {titleText()}
                              </Text>
                            </View>
                            <Text
                              class={`text-[14px] font-semibold tabular-nums shrink-0 ${
                                meta()?.textClass ?? "text-foreground"
                              }`}
                            >
                              {meta()?.sign ?? ""}
                              {formatAmount(tx().amount_cents, cur())}
                            </Text>
                          </View>
                          <Text class="text-[11px] text-muted-foreground truncate">
                            {subtitleText()}
                          </Text>
                        </Button>

                        <Menu
                          open={props.mobileMenuRowId() === tx().id}
                          presentation="auto"
                          placement="bottom"
                          align="end"
                          offset={4}
                          backdropClass="bg-black/35"
                          popupClass="rounded-[12px] border border-border bg-popover shadow-2xl p-1.5 min-w-[176px]"
                          onOpenChange={(e) => {
                            props.onMobileMenuOpenChange(tx().id, Boolean(e.open));
                          }}
                          trigger={
                            <Button
                              testID={`tx-mobile-more-${idx()}`}
                              accessibilityLabel={t("transactions.menu.detail")}
                              class="w-12 h-12 rounded-[8px] items-center justify-center active:bg-accent shrink-0"
                            >
                              <Text class="text-[18px] leading-[1] text-muted-foreground">⋯</Text>
                            </Button>
                          }
                        >
                          <View testID="tx-context-menu" class="gap-0.5">
                            <MenuItem
                              testID="tx-menu-detail"
                              class="h-12 rounded-[8px] px-3 justify-center hover:bg-accent focus:bg-accent active:bg-accent"
                              onSelect={() => props.onOpenDetail(tx())}
                            >
                              <Text class="text-[14px] text-foreground">
                                {t("transactions.menu.detail")}
                              </Text>
                            </MenuItem>
                            <If when={supportsRowEdit(tx())}>
                              <MenuItem
                                testID="tx-menu-edit"
                                class="h-12 rounded-[8px] px-3 justify-center hover:bg-accent focus:bg-accent active:bg-accent"
                                onSelect={() => props.onOpenEdit(tx())}
                              >
                                <Text class="text-[14px] text-foreground">
                                  {t("transactions.menu.edit")}
                                </Text>
                              </MenuItem>
                            </If>
                            <If when={supportsRowDuplicate(tx())}>
                              <MenuItem
                                testID="tx-menu-duplicate"
                                class="h-12 rounded-[8px] px-3 justify-center hover:bg-accent focus:bg-accent active:bg-accent"
                                onSelect={() => props.onOpenDuplicate(tx())}
                              >
                                <Text class="text-[14px] text-foreground">
                                  {t("transactions.menu.duplicate")}
                                </Text>
                              </MenuItem>
                            </If>
                            <If when={tx().kind === "expense" && tx().fundings.length === 0}>
                              <MenuItem
                                testID="tx-menu-refund"
                                class="h-12 rounded-[8px] px-3 justify-center hover:bg-accent focus:bg-accent active:bg-accent"
                                onSelect={() => props.onOpenRefund(tx())}
                              >
                                <Text class="text-[14px] text-foreground">
                                  {t("transactions.menu.refund")}
                                </Text>
                              </MenuItem>
                            </If>
                            <MenuSeparator class="h-[1px] bg-border/70 my-0.5" />
                            <MenuItem
                              testID="tx-menu-delete"
                              destructive
                              class="h-12 rounded-[8px] px-3 justify-center hover:bg-destructive/12 focus:bg-destructive/12 active:bg-destructive/12"
                              onSelect={() => props.onRequestDelete(tx())}
                            >
                              <Text class="text-[14px] text-destructive">
                                {t("transactions.menu.delete")}
                              </Text>
                            </MenuItem>
                          </View>
                        </Menu>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </Scroll>
          </If>
        }
      >
        <View class="flex-1 py-14 items-center justify-center">
          <Text class="text-[13px] text-muted-foreground">{t("common.startup.loading")}</Text>
        </View>
      </If>
    </View>
  );
}
