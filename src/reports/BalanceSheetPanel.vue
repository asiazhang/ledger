<script setup lang="ts">
import { computed } from "vue";
import { NAlert, NButton, NCard, NEmpty, NSpin, NTag, NText } from "naive-ui";
import InfoTip from "@/components/InfoTip.vue";
import { t } from "@ledger/i18n";
import { formatAmount } from "@ledger/money";
import { useReferenceStore } from "@/stores/reference";
import AccountLink from "@/accounts/AccountLink.vue";
import type { BalanceSheetBucket, BalanceSheetReport } from "@ledger/types";
import {
  bsBucket,
  bsBucketHeader,
  bsColumns,
  bsHeader,
  bsHeaderDate,
  bsRow,
  bsRowAmount,
  bsRowMain,
  bsRowNameLine,
  bsRowSub,
  bsSideHeading,
  bsSidePanel,
  bsSummaryItem,
  bsSummaryLabel,
  bsSummaryOp,
  bsSummaryRow,
  bsSummaryValue,
} from "./BalanceSheetPanel.css";

const props = defineProps<{
  report: BalanceSheetReport | null;
  loading: boolean;
  error: string | null;
}>();

const emit = defineEmits<{ (e: "retry"): void }>();

const reference = useReferenceStore();

function fmt(cents: number, code: string): string {
  return formatAmount(cents, reference.getCurrency(code));
}

function hasItems(bucket: BalanceSheetBucket): boolean {
  return bucket.accounts.length > 0 || bucket.physical_assets.length > 0;
}

const assetBuckets = computed(() =>
  (props.report?.buckets ?? []).filter((b) => b.side === "asset" && hasItems(b)),
);

const liabilityBuckets = computed(() =>
  (props.report?.buckets ?? []).filter((b) => b.side === "liability" && hasItems(b)),
);
</script>

<template>
  <NCard size="small" data-testid="balance-sheet-card">
    <template #header>
      <div :class="bsHeader">
        <span>{{ t("reports.balanceSheet.title") }}</span>
        <NTag size="small" :bordered="false" type="info" data-testid="balance-sheet-as-of-tag">
          {{ t("reports.balanceSheet.asOfTag") }}
        </NTag>
        <InfoTip
          :text="t('reports.balanceSheet.tooltip')"
          :aria-label="t('reports.balanceSheet.tooltipAria')"
          test-id="balance-sheet-info-tip"
        />
        <span v-if="report" :class="bsHeaderDate" data-testid="balance-sheet-as-of-date">
          {{ t("reports.balanceSheet.asOfDate", { date: report.as_of_date }) }}
        </span>
      </div>
    </template>

    <NSpin :show="loading">
      <NAlert v-if="error" type="error" :show-icon="true" data-testid="balance-sheet-error">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: 12px">
          <span>{{ t("reports.balanceSheet.loadError", { message: error }) }}</span>
          <NButton size="tiny" data-testid="balance-sheet-retry" @click="emit('retry')">
            {{ t("reports.balanceSheet.retry") }}
          </NButton>
        </div>
      </NAlert>

      <template v-else-if="report">
        <div :class="bsSummaryRow" data-testid="balance-sheet-summary">
          <div :class="bsSummaryItem">
            <span :class="bsSummaryLabel">{{ t("reports.balanceSheet.totalAssets") }}</span>
            <span :class="bsSummaryValue" data-testid="balance-sheet-total-assets">
              {{ fmt(report.total_assets_cents, report.native_currency) }}
            </span>
          </div>
          <span :class="bsSummaryOp">−</span>
          <div :class="bsSummaryItem">
            <span :class="bsSummaryLabel">{{ t("reports.balanceSheet.totalLiabilities") }}</span>
            <span :class="bsSummaryValue" data-testid="balance-sheet-total-liabilities">
              {{ fmt(report.total_liabilities_cents, report.native_currency) }}
            </span>
          </div>
          <span :class="bsSummaryOp">=</span>
          <div :class="bsSummaryItem">
            <span :class="bsSummaryLabel">{{ t("reports.balanceSheet.netWorth") }}</span>
            <span :class="bsSummaryValue" data-testid="balance-sheet-net-worth">
              {{ fmt(report.net_worth_cents, report.native_currency) }}
            </span>
          </div>
        </div>

        <NAlert
          v-if="report.hidden_holdings_native_cents !== 0"
          type="info"
          :show-icon="true"
          style="margin-bottom: 10px"
          data-testid="balance-sheet-hidden-holding-note"
        >
          {{
            t("reports.balanceSheet.hiddenHoldingNote", {
              amount: fmt(report.hidden_holdings_native_cents, report.native_currency),
            })
          }}
        </NAlert>

        <NAlert
          v-if="report.unpriced_holding_count > 0"
          type="warning"
          :show-icon="true"
          style="margin-bottom: 10px"
          data-testid="balance-sheet-unpriced-notice"
        >
          {{ t("reports.balanceSheet.unpricedNotice", { count: report.unpriced_holding_count }) }}
        </NAlert>

        <div :class="bsColumns">
          <section :class="bsSidePanel" data-testid="balance-sheet-assets-side">
            <div :class="bsSideHeading">
              <span>{{ t("reports.balanceSheet.assetsSide") }}</span>
              <span class="tabular-nums">
                {{ fmt(report.total_assets_cents, report.native_currency) }}
              </span>
            </div>
            <NEmpty
              v-if="assetBuckets.length === 0"
              size="small"
              :description="t('reports.balanceSheet.emptySide')"
            />
            <div
              v-for="bucket in assetBuckets"
              :key="bucket.key"
              :class="bsBucket"
              :data-testid="`balance-sheet-bucket-${bucket.key}`"
            >
              <div :class="bsBucketHeader">
                <span>{{ t(`reports.balanceSheet.buckets.${bucket.key}`) }}</span>
                <span class="tabular-nums">
                  {{ fmt(bucket.total_native_cents, report.native_currency) }}
                </span>
              </div>
              <div
                v-for="item in bucket.accounts"
                :key="item.account_id"
                :class="bsRow"
                :data-testid="`balance-sheet-account-${item.account_id}`"
              >
                <div :class="bsRowMain">
                  <span :class="bsRowNameLine">
                    <AccountLink :account-id="item.account_id" :name="item.account_name" />
                    <NTag
                      v-if="item.is_archived"
                      size="tiny"
                      :bordered="false"
                      data-testid="balance-sheet-archived-badge"
                    >
                      {{ t("reports.balanceSheet.archived") }}
                    </NTag>
                    <NTag
                      v-if="item.is_hidden"
                      size="tiny"
                      :bordered="false"
                      type="info"
                      data-testid="balance-sheet-hidden-badge"
                    >
                      {{ t("reports.balanceSheet.hiddenHolding") }}
                    </NTag>
                  </span>
                  <span v-if="item.holdings_native_cents !== 0" :class="bsRowSub">
                    {{
                      t("reports.balanceSheet.cashSub", {
                        amount: fmt(item.native_balance_cents, report.native_currency),
                      })
                    }}
                    ·
                    {{
                      t("reports.balanceSheet.holdingsSub", {
                        amount: fmt(item.holdings_native_cents, report.native_currency),
                      })
                    }}
                  </span>
                  <span v-else-if="item.currency_code !== report.native_currency" :class="bsRowSub">
                    {{ fmt(item.balance_cents, item.currency_code) }}
                  </span>
                </div>
                <span :class="bsRowAmount">
                  {{ fmt(item.total_native_cents, report.native_currency) }}
                </span>
              </div>
              <div
                v-for="asset in bucket.physical_assets"
                :key="asset.asset_id"
                :class="bsRow"
                :data-testid="`balance-sheet-asset-${asset.asset_id}`"
              >
                <div :class="bsRowMain">
                  <span>{{ asset.name }}</span>
                  <span :class="bsRowSub">
                    {{ t("reports.balanceSheet.valuationDate", { date: asset.valuation_date }) }}
                    <template v-if="asset.currency_code !== report.native_currency">
                      · {{ fmt(asset.valuation_cents, asset.currency_code) }}
                    </template>
                  </span>
                </div>
                <span :class="bsRowAmount">
                  {{ fmt(asset.native_valuation_cents, report.native_currency) }}
                </span>
              </div>
            </div>
          </section>

          <section :class="bsSidePanel" data-testid="balance-sheet-liabilities-side">
            <div :class="bsSideHeading">
              <span>{{ t("reports.balanceSheet.liabilitiesSide") }}</span>
              <span class="tabular-nums">
                {{ fmt(-report.total_liabilities_cents, report.native_currency) }}
              </span>
            </div>
            <NEmpty
              v-if="liabilityBuckets.length === 0"
              size="small"
              :description="t('reports.balanceSheet.emptySide')"
            />
            <div
              v-for="bucket in liabilityBuckets"
              :key="bucket.key"
              :class="bsBucket"
              :data-testid="`balance-sheet-bucket-${bucket.key}`"
            >
              <div :class="bsBucketHeader">
                <span>{{ t(`reports.balanceSheet.buckets.${bucket.key}`) }}</span>
                <span class="tabular-nums">
                  {{ fmt(bucket.total_native_cents, report.native_currency) }}
                </span>
              </div>
              <div
                v-for="item in bucket.accounts"
                :key="item.account_id"
                :class="bsRow"
                :data-testid="`balance-sheet-account-${item.account_id}`"
              >
                <div :class="bsRowMain">
                  <span :class="bsRowNameLine">
                    <AccountLink :account-id="item.account_id" :name="item.account_name" />
                    <NTag
                      v-if="item.is_archived"
                      size="tiny"
                      :bordered="false"
                      data-testid="balance-sheet-archived-badge"
                    >
                      {{ t("reports.balanceSheet.archived") }}
                    </NTag>
                  </span>
                  <span v-if="item.currency_code !== report.native_currency" :class="bsRowSub">
                    {{ fmt(item.balance_cents, item.currency_code) }}
                  </span>
                </div>
                <span :class="bsRowAmount">
                  {{ fmt(item.total_native_cents, report.native_currency) }}
                </span>
              </div>
            </div>
          </section>
        </div>
      </template>

      <NText v-else depth="3" style="font-size: 12px">
        {{ t("reports.balanceSheet.equation") }}
      </NText>
    </NSpin>
  </NCard>
</template>
