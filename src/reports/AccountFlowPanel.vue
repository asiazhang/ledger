<script setup lang="ts">
import { computed, h } from "vue";
import { NCard, NDataTable, NEmpty, NTag, NText } from "naive-ui";
import type { DataTableColumns } from "naive-ui";
import { t } from "@ledger/i18n";
import { useWindowTier } from "@ledger/window-tier";
import { formatAmount } from "@ledger/money";
import type { AccountFlowReport, AccountFlowRow } from "@ledger/types";
import { accountFlowMobile, accountFlowMobileSub, accountFlowName } from "./AccountFlowPanel.css";

const props = defineProps<{ report: AccountFlowReport }>();
const emit = defineEmits<{ (e: "drilldown", accountId: string): void }>();

const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const renderAccountName = (row: AccountFlowRow) =>
  h(
    "button",
    {
      type: "button",
      class: ["underline-link", accountFlowName],
      "data-testid": "account-flow-name",
      onClick: (event: MouseEvent) => {
        event.stopPropagation();
        emit("drilldown", row.account_id);
      },
      onKeydown: (event: KeyboardEvent) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          event.stopPropagation();
          emit("drilldown", row.account_id);
        }
      },
    },
    [
      row.account_name,
      row.is_archived
        ? h(
            NTag,
            { size: "tiny", bordered: false, style: "margin-left: 6px" },
            { default: () => t("reports.accountFlow.archived") },
          )
        : null,
    ],
  );

const columns = computed<DataTableColumns<AccountFlowRow>>(() => {
  if (isMobileTier.value) {
    return [
      {
        title: t("reports.accountFlow.columns.account"),
        key: "account_name",
        render: (row) =>
          h("div", { class: accountFlowMobile }, [
            renderAccountName(row),
            h(
              "span",
              { class: [accountFlowMobileSub, "tabular-nums"] },
              `${t("reports.accountFlow.columns.income")} ${formatAmount(row.income_cents)} · ${t("reports.accountFlow.columns.count")} ${row.transaction_count}`,
            ),
          ]),
      },
      {
        title: t("reports.accountFlow.columns.expense"),
        key: "expense_cents",
        align: "right",
        render: (row) =>
          h(
            "span",
            { class: "tabular-nums", "data-testid": "account-flow-expense" },
            formatAmount(row.expense_cents),
          ),
      },
    ];
  }
  return [
    {
      title: t("reports.accountFlow.columns.account"),
      key: "account_name",
      render: renderAccountName,
    },
    {
      title: t("reports.accountFlow.columns.income"),
      key: "income_cents",
      align: "right",
      render: (row) =>
        h(
          "span",
          { class: "tabular-nums", "data-testid": "account-flow-income" },
          formatAmount(row.income_cents),
        ),
    },
    {
      title: t("reports.accountFlow.columns.expense"),
      key: "expense_cents",
      align: "right",
      render: (row) =>
        h(
          "span",
          { class: "tabular-nums", "data-testid": "account-flow-expense" },
          formatAmount(row.expense_cents),
        ),
    },
    {
      title: t("reports.accountFlow.columns.net"),
      key: "net",
      align: "right",
      render: (row) =>
        h("span", { class: "tabular-nums" }, formatAmount(row.income_cents - row.expense_cents)),
    },
    {
      title: t("reports.accountFlow.columns.count"),
      key: "transaction_count",
      align: "right",
      render: (row) => h("span", { class: "tabular-nums" }, String(row.transaction_count)),
    },
  ];
});

function rowProps(row: AccountFlowRow) {
  return {
    style: "cursor: pointer;",
    "data-testid": "account-flow-row",
    onClick: () => emit("drilldown", row.account_id),
  };
}
</script>

<template>
  <NCard size="small" :title="t('reports.accountFlow.title')" data-testid="account-flow-card">
    <NText depth="3" style="font-size: 12px; display: block; margin-bottom: 8px">
      {{ t("reports.accountFlow.note") }}
    </NText>
    <NText
      v-if="report.rows.length > 0"
      class="tabular-nums"
      style="font-size: 12px; display: block; margin-bottom: 8px"
      data-testid="account-flow-totals"
    >
      {{
        t("reports.accountFlow.totals", {
          income: formatAmount(report.total_income_cents),
          expense: formatAmount(report.total_expense_cents),
        })
      }}
    </NText>
    <NEmpty
      v-if="report.rows.length === 0"
      :description="t('reports.accountFlow.empty')"
      data-testid="account-flow-empty"
    />
    <div v-else :style="isMobileTier ? undefined : { maxHeight: '320px', overflowY: 'auto' }">
      <NDataTable
        data-testid="account-flow-table"
        :columns="columns"
        :data="report.rows"
        :bordered="false"
        size="small"
        :row-key="(row: AccountFlowRow) => row.account_id"
        :row-props="rowProps"
      />
    </div>
  </NCard>
</template>
