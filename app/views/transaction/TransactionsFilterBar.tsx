import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { ActionIcon, PinyinCombobox, UnifiedPeriodPicker } from "../../components";
import { t, type TranslationKey } from "nsh/i18n";
import { formatAmount } from "../../money";
import type { TransactionSearchSummary } from "../../types";
import {
  KIND_META,
  MAIN_LIST_KINDS,
  UNCATEGORIZED_ONLY,
  categoryManagerOpen,
  currentPeriodValue,
  setTxHideInvestmentRelated,
  toggleKindInSelection,
  txFilterAccountId,
  txFilterCategoryId,
  txFilterKinds,
  txFilterMerchantId,
  txFilterPeriod,
  txFilterUnit,
  txHideInvestmentRelated,
  txPage,
  type PeriodUnit,
} from "../../state/coreDomain";
import { isMobileTier, showShortcutHints } from "../../state/responsive";
import {
  accounts,
  baseCurrency,
  categories,
  categoryPath,
  currencyByCode,
  merchants,
} from "../../state/referenceStore";
import { navigate } from "../../state/router";
import type { EditableKind } from "./TransactionModal";

export interface TransactionsFilterBarProps {
  summary: () => TransactionSearchSummary;
  hasFilters: () => boolean;
  batchMode: () => boolean;
  onToggleBatchMode: () => void;
  mobileFiltersOpen: () => boolean;
  onToggleMobileFilters: () => void;
  onOpenCreate: (kind: EditableKind) => void;
  onResetFilters: () => void;
}

export function TransactionsFilterBar(props: TransactionsFilterBarProps) {
  const accountItems = () =>
    accounts().map((a) => ({
      value: a.id,
      title: a.is_archived ? `${a.name}（已归档）` : a.name,
    }));

  const merchantItems = () =>
    [...merchants()]
      .sort((a, b) => a.name.localeCompare(b.name, "zh"))
      .map((m) => ({ value: m.id, title: m.name }));

  const categoryFilterItems = () => {
    const list = categories().filter((c) => !c.is_deleted);
    const parentName = new Map(list.filter((c) => c.parent_id === null).map((c) => [c.id, c.name]));
    return [
      { value: UNCATEGORIZED_ONLY, title: t("transactions.filter.uncategorized") },
      ...list
        .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "zh"))
        .map((c) => {
          const p = c.parent_id ? parentName.get(c.parent_id) : undefined;
          return {
            value: c.id,
            title: p ? `${p} > ${c.name}` : c.name,
          };
        }),
    ];
  };

  const baseCur = () => currencyByCode(baseCurrency());

  const categoryFilterText = () => {
    const cid = txFilterCategoryId();
    if (!cid) return null;
    if (cid === UNCATEGORIZED_ONLY) return t("transactions.filter.uncategorized");
    return categoryPath(cid) || cid;
  };

  return (
    <View class="rounded-[12px] border border-border bg-card p-3 gap-2.5">
      <View class="flex-row flex-wrap items-center justify-between gap-2 min-w-0">
        <View
          class={
            isMobileTier()
              ? "w-full min-w-0 flex-row items-center gap-2"
              : "flex-row flex-wrap items-center gap-2"
          }
        >
          <View class="shrink-0 h-8 flex-row items-center rounded-[6px] border border-border/80 bg-background p-0.5">
            {(
              [
                { id: "month", label: "月", shortcut: "m" },
                { id: "quarter", label: "季", shortcut: "q" },
                { id: "year", label: "年", shortcut: "y" },
              ] as { id: PeriodUnit; label: string; shortcut: string }[]
            ).map((u) => (
              <Button
                testID={`tx-unit-${u.id}`}
                class={`rounded-[4px] px-2.5 h-[26px] flex-row items-center justify-center gap-1 ${
                  txFilterUnit() === u.id ? "bg-primary" : "hover:bg-accent"
                }`}
                onPress={() => {
                  txFilterUnit.set(u.id);
                  txFilterPeriod.set(currentPeriodValue(u.id));
                  txPage.set(1);
                }}
              >
                <Text
                  class={`text-[12px] whitespace-nowrap ${
                    txFilterUnit() === u.id
                      ? "text-primary-foreground font-medium"
                      : "text-foreground"
                  }`}
                >
                  {u.label}
                </Text>
                <If when={showShortcutHints()}>
                  <Text
                    class={`text-[10px] whitespace-nowrap ${
                      txFilterUnit() === u.id
                        ? "text-primary-foreground/75"
                        : "text-muted-foreground"
                    }`}
                  >
                    {u.shortcut}
                  </Text>
                </If>
              </Button>
            ))}
          </View>

          <View class={isMobileTier() ? "flex-1 min-w-0" : "w-[208px]"}>
            <UnifiedPeriodPicker
              mode={txFilterUnit()}
              name="tx-list-period"
              value={txFilterPeriod}
              onChange={(v) => {
                txFilterPeriod.set(v);
                txPage.set(1);
              }}
              showStepper
              stepShortcutHints={showShortcutHints() ? [",", "."] : undefined}
              inputTestID="tx-period-input"
            />
          </View>

          <If when={!isMobileTier() && txFilterPeriod() !== null}>
            <Button
              testID="tx-period-clear"
              class="h-8 px-2.5 rounded-[6px] border border-border bg-background hover:bg-accent flex-row items-center justify-center gap-1"
              onPress={() => {
                txFilterPeriod.set(null);
                txPage.set(1);
              }}
            >
              <Text class="text-[12px] text-foreground whitespace-nowrap">全部</Text>
              <If when={showShortcutHints()}>
                <Text class="text-[10px] text-muted-foreground">Esc</Text>
              </If>
            </Button>
          </If>
        </View>

        <If
          when={!isMobileTier()}
          else={
            <View class="flex-row flex-wrap items-center gap-1.5">
              <Button
                testID="tx-mobile-filter-toggle"
                class={`h-8 px-3 rounded-[6px] border items-center justify-center ${
                  props.mobileFiltersOpen() || props.hasFilters()
                    ? "border-primary/50 bg-primary/12"
                    : "border-border bg-background active:bg-accent"
                }`}
                onPress={props.onToggleMobileFilters}
              >
                <Text
                  class={`text-[13px] whitespace-nowrap ${
                    props.mobileFiltersOpen() || props.hasFilters()
                      ? "text-primary font-medium"
                      : "text-foreground"
                  }`}
                >
                  {props.mobileFiltersOpen()
                    ? t("common.globalErrorBanner.collapse")
                    : t("transactions.filter.toggle")}
                </Text>
              </Button>
              <Button
                testID="tx-search-btn"
                class="h-8 px-3 rounded-[6px] border border-border bg-background active:bg-accent items-center justify-center"
                onPress={() => {
                  navigate("search");
                }}
              >
                <Text class="text-[12px] text-foreground whitespace-nowrap">
                  {t("transactions.filter.search")}
                </Text>
              </Button>
              <If when={txFilterPeriod() !== null}>
                <Button
                  testID="tx-period-clear"
                  class="h-8 px-3 rounded-[6px] border border-border bg-background active:bg-accent items-center justify-center"
                  onPress={() => {
                    txFilterPeriod.set(null);
                    txPage.set(1);
                  }}
                >
                  <Text class="text-[12px] text-foreground whitespace-nowrap">全部</Text>
                </Button>
              </If>
            </View>
          }
        >
          <View class="flex-row flex-wrap items-center gap-1.5">
            <Button
              testID="tx-batch-mode-toggle"
              class={`h-8 px-2.5 rounded-[6px] border flex-row items-center justify-center gap-1.5 ${
                props.batchMode()
                  ? "border-warning/60 bg-warning/15"
                  : "border-border bg-background hover:bg-accent"
              }`}
              onPress={props.onToggleBatchMode}
            >
              <ActionIcon
                name="trash"
                tone={() => (props.batchMode() ? "warning" : "muted")}
                size={13}
              />
              <Text
                class={`text-[12px] whitespace-nowrap ${
                  props.batchMode() ? "text-warning font-medium" : "text-foreground"
                }`}
              >
                {t("transactions.batchDelete.mode")}
              </Text>
            </Button>

            <Button
              testID="tx-categories-open-btn"
              class="min-h-8 py-1 px-2.5 rounded-[6px] border border-border bg-background hover:bg-accent flex-row items-center justify-center gap-1.5"
              onPress={() => {
                categoryManagerOpen.set(true);
              }}
            >
              <ActionIcon name="tag" tone="muted" size={13} />
              <Text class="text-[12px] text-foreground whitespace-nowrap">分类</Text>
            </Button>

            <Button
              testID="tx-search-btn"
              class="min-h-8 py-1 px-2.5 rounded-[6px] border border-border bg-background hover:bg-accent flex-row items-center justify-center gap-1.5"
              onPress={() => {
                navigate("search");
              }}
            >
              <ActionIcon name="search" tone="muted" size={13} />
              <Text class="text-[12px] text-foreground whitespace-nowrap">
                {t("transactions.filter.search")}
              </Text>
              <If when={showShortcutHints()}>
                <Text class="text-[10px] text-muted-foreground whitespace-nowrap">s</Text>
              </If>
            </Button>

            <Button
              testID="tx-create-btn"
              class="min-h-8 py-1 px-3 rounded-[6px] bg-primary flex-row items-center justify-center gap-1.5"
              onPress={() => {
                props.onOpenCreate("expense");
              }}
            >
              <ActionIcon name="plus" tone="onPrimary" size={13} />
              <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                {t("transactions.create.button")}
              </Text>
              <If when={showShortcutHints()}>
                <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">a</Text>
              </If>
            </Button>
          </View>
        </If>
      </View>

      <If when={!isMobileTier() || props.mobileFiltersOpen()}>
        <View class="flex-row flex-wrap items-center gap-2">
          <View class={isMobileTier() ? "w-full" : "w-[170px]"}>
            <PinyinCombobox
              name="tx-filter-account"
              inputTestID="tx-filter-account"
              items={accountItems()}
              value={txFilterAccountId}
              placeholder="筛选账户…"
              onChange={(v) => {
                txFilterAccountId.set(v);
                txPage.set(1);
              }}
            />
          </View>

          <View class={isMobileTier() ? "w-full" : "w-[170px]"}>
            <PinyinCombobox
              name="tx-filter-merchant"
              inputTestID="tx-filter-merchant"
              items={merchantItems()}
              value={txFilterMerchantId}
              placeholder="筛选商户…"
              onChange={(v) => {
                txFilterMerchantId.set(v);
                txPage.set(1);
              }}
            />
          </View>

          <View class={isMobileTier() ? "w-full" : "w-[170px]"}>
            <PinyinCombobox
              name="tx-filter-category"
              inputTestID="tx-filter-category"
              items={categoryFilterItems()}
              value={txFilterCategoryId}
              placeholder="筛选分类…"
              onChange={(v) => {
                txFilterCategoryId.set(v);
                txPage.set(1);
              }}
            />
          </View>

          <If when={isMobileTier()}>
            <View class="flex-row flex-wrap items-center gap-1.5 w-full">
              <Button
                testID="tx-hide-investment-toggle"
                class={`min-h-7 py-0.5 px-3 rounded-[6px] border items-center justify-center ${
                  txHideInvestmentRelated()
                    ? "border-primary/50 bg-primary/12"
                    : "border-border bg-background active:bg-accent"
                }`}
                onPress={() => {
                  setTxHideInvestmentRelated(!txHideInvestmentRelated());
                  txPage.set(1);
                }}
              >
                <Text
                  class={`text-[12px] whitespace-nowrap ${
                    txHideInvestmentRelated() ? "text-primary font-medium" : "text-foreground"
                  }`}
                >
                  {txHideInvestmentRelated() ? "已隐藏投资流水" : "隐藏投资"}
                </Text>
              </Button>
            </View>
          </If>

          <View class="flex-row flex-wrap items-center gap-1">
            {MAIN_LIST_KINDS.map((k, idx) => {
              const selected = () => (txFilterKinds() ?? []).includes(k);
              const hintKey = ["i", "e", "t", "r"][idx] ?? "";
              return (
                <Button
                  testID={`tx-kind-chip-${k}`}
                  class={`px-2.5 min-h-7 py-0.5 rounded-[5px] border flex-row items-center justify-center gap-1 ${
                    selected()
                      ? "border-primary/50 bg-primary/15"
                      : "border-border bg-background hover:bg-accent"
                  }`}
                  onPress={() => {
                    txFilterKinds.set(toggleKindInSelection(txFilterKinds(), k));
                    txPage.set(1);
                  }}
                >
                  <Text
                    class={`text-[11px] whitespace-nowrap ${
                      selected() ? "text-primary font-medium" : "text-foreground"
                    }`}
                  >
                    {t(KIND_META[k].labelKey as TranslationKey)}
                  </Text>
                  <If when={showShortcutHints() && hintKey.length > 0}>
                    <Text
                      class={`text-[10px] whitespace-nowrap ${
                        selected() ? "text-primary/75" : "text-muted-foreground"
                      }`}
                    >
                      {hintKey}
                    </Text>
                  </If>
                </Button>
              );
            })}
          </View>

          <If when={categoryFilterText() !== null}>
            <Button
              testID="tx-category-filter-clear"
              class="px-2.5 h-7 rounded-[5px] border border-primary/40 bg-primary/10 flex-row items-center gap-1 justify-center"
              onPress={() => {
                txFilterCategoryId.set(null);
                txPage.set(1);
              }}
            >
              <Text class="text-[11px] text-primary whitespace-nowrap">
                分类：{categoryFilterText() ?? ""} ×
              </Text>
            </Button>
          </If>

          <If when={props.hasFilters()}>
            <Button
              testID="tx-filters-reset"
              class="px-2.5 h-7 rounded-[5px] hover:bg-accent flex-row items-center justify-center gap-1"
              onPress={props.onResetFilters}
            >
              <ActionIcon name="x" tone="muted" size={12} />
              <Text class="text-[11px] text-muted-foreground whitespace-nowrap">
                {t("transactions.filter.clear")}
              </Text>
              <If when={showShortcutHints()}>
                <Text class="text-[10px] text-muted-foreground">Esc</Text>
              </If>
            </Button>
          </If>
        </View>
      </If>

      <View class="flex-row flex-wrap items-center justify-between gap-x-4 gap-y-1.5 pt-2 border-t border-border/60">
        <View class="flex-row flex-wrap items-center gap-4">
          <View class="flex-row items-center gap-1">
            <Text class="text-[11px] text-muted-foreground">净收入</Text>
            <Text
              testID="tx-summary-income"
              class="text-[12px] font-semibold text-success tabular-nums"
            >
              {formatAmount(props.summary().income_net_cents, baseCur())}
            </Text>
          </View>
          <View class="flex-row items-center gap-1">
            <Text class="text-[11px] text-muted-foreground">净支出</Text>
            <Text
              testID="tx-summary-expense"
              class="text-[12px] font-semibold text-destructive tabular-nums"
            >
              {formatAmount(props.summary().expense_net_cents, baseCur())}
            </Text>
          </View>
          <View class="flex-row items-center gap-1">
            <Text class="text-[11px] text-muted-foreground">结余</Text>
            <Text
              testID="tx-summary-net"
              class="text-[12px] font-semibold text-foreground tabular-nums"
            >
              {formatAmount(
                props.summary().income_net_cents - props.summary().expense_net_cents,
                baseCur(),
              )}
            </Text>
          </View>
          <View class="flex-row items-center gap-1">
            <Text class="text-[11px] text-muted-foreground">转账</Text>
            <Text
              testID="tx-summary-transfer"
              class="text-[12px] font-medium text-info tabular-nums"
            >
              {formatAmount(props.summary().transfer_cents, baseCur())}
            </Text>
          </View>
        </View>
        <If when={!isMobileTier()}>
          <Button
            testID="tx-hide-investment-toggle"
            class={`h-6 px-2 rounded-full flex-row items-center justify-center gap-1 ${
              txHideInvestmentRelated()
                ? "border border-primary/40 bg-primary/12"
                : "hover:bg-accent"
            }`}
            onPress={() => {
              setTxHideInvestmentRelated(!txHideInvestmentRelated());
              txPage.set(1);
            }}
          >
            <ActionIcon
              name={() => (txHideInvestmentRelated() ? "eye-off" : "eye")}
              tone={() => (txHideInvestmentRelated() ? "primary" : "muted")}
              size={12}
            />
            <Text
              class={`text-[11px] whitespace-nowrap ${
                txHideInvestmentRelated() ? "text-primary font-medium" : "text-muted-foreground"
              }`}
            >
              {txHideInvestmentRelated() ? "已隐藏投资流水" : "隐藏投资"}
            </Text>
          </Button>
        </If>
      </View>
    </View>
  );
}
