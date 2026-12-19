<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { NAlert, NButton, NCard, NSpace, NText, useMessage } from "naive-ui";
import { api } from "@ledger/api";
import { t } from "@ledger/i18n";
import { dayDiff, todayStr } from "@ledger/utils/date";
import { useReferenceStore } from "@/stores/reference";
import { useFxSync } from "@/settings/useFxSync";

const FX_STALE_DAYS = 10;

const message = useMessage();
const reference = useReferenceStore();

const { syncing, syncError, report, stageText, sync } = useFxSync();

const latestPricedAt = ref<string | null>(null);
const baseCurrencyCode = ref("");
const statusLoaded = ref(false);

async function loadStatus(): Promise<void> {
  const [ratesResult, baseResult] = await Promise.allSettled([
    api.listExchangeRates(),
    api.getBaseCurrency(),
  ]);
  if (ratesResult.status === "fulfilled") {
    const dates = ratesResult.value
      .map((r) => r.priced_at)
      .filter((d) => dayDiff(d, todayStr()) !== null)
      .sort();
    latestPricedAt.value = dates.at(-1) ?? null;
  }
  if (baseResult.status === "fulfilled") {
    baseCurrencyCode.value = baseResult.value.code;
  }
  statusLoaded.value = ratesResult.status === "fulfilled" && baseResult.status === "fulfilled";
}

onMounted(() => {
  void loadStatus();
});

const staleDays = computed(() => {
  if (!latestPricedAt.value) return null;
  const diff = dayDiff(latestPricedAt.value, todayStr());
  return diff === null ? null : -diff;
});

const hasForeignCurrencyAccount = computed(
  () =>
    baseCurrencyCode.value !== "" &&
    reference.accounts.some((a) => a.currency_code !== baseCurrencyCode.value),
);

const showNoForeignFact = computed(
  () => statusLoaded.value && baseCurrencyCode.value !== "" && !hasForeignCurrencyAccount.value,
);

const showStaleFact = computed(
  () =>
    statusLoaded.value &&
    hasForeignCurrencyAccount.value &&
    staleDays.value !== null &&
    staleDays.value >= FX_STALE_DAYS &&
    !syncing.value,
);

const successText = computed(() =>
  report.value
    ? t("settings.fxSync.ok", {
        points: report.value.persist.points,
        earliest: report.value.persist.earliest ?? "-",
        latest: report.value.persist.latest ?? "-",
      })
    : "",
);

async function syncNow(): Promise<void> {
  const result = await sync();
  if (result) {
    message.success(successText.value);
    await loadStatus();
  }
}
</script>

<template>
  <NCard :title="t('settings.fxSync.title')" size="small">
    <NSpace vertical :size="12">
      <NText depth="3">{{ t("settings.fxSync.hint") }}</NText>

      <NAlert v-if="showStaleFact" type="info" :show-icon="false" data-testid="fx-sync-stale">
        {{
          t("settings.fxSync.stale", {
            latest: latestPricedAt ?? "-",
            days: staleDays ?? 0,
          })
        }}
      </NAlert>
      <NText v-else-if="showNoForeignFact" depth="3" data-testid="fx-sync-no-foreign">
        {{ t("settings.fxSync.noForeign") }}
      </NText>

      <!-- 失败原因优先于上次成功报告（错误位就地重显，错误文案按码本地化可分辨） -->
      <NAlert v-if="syncError" type="error" :show-icon="true">
        {{ syncError }}
      </NAlert>
      <NAlert v-else-if="report" type="success" :show-icon="true">
        {{ successText }}
      </NAlert>

      <NButton size="small" type="primary" :loading="syncing" :disabled="syncing" @click="syncNow">
        {{ t("settings.fxSync.action") }}
      </NButton>

      <!-- 阶段文字（issue #1762）：按钮下方一行真实文本，随真实阶段流转 -->
      <NText v-if="stageText" depth="3">{{ stageText }}</NText>
    </NSpace>
  </NCard>
</template>
