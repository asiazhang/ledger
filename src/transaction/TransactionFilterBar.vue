<script setup lang="ts">
import { computed, ref } from "vue";
import { t } from "@ledger/i18n";
import { NButton, NIcon, NSwitch, NTag, useThemeVars } from "naive-ui";
import { ChevronDown } from "@vicons/ionicons5";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import type { AccountOption } from "@/accounts/account-option-pin";
import type { TransactionKind } from "@ledger/types";
import {
  filterBarRow,
  filterControlsContents,
  filterControlsMobileBody,
  filterSpacer,
  switchLabel,
  switchLabelTouch,
  touchTarget,
} from "./transaction-list-chrome.css.ts";

const props = defineProps<{
  isMobile: boolean;
  involvingAccountId: string | null;
  merchantId: string | null;
  kinds: TransactionKind[] | null;
  accountOptions: AccountOption[];
  merchantOptions: Array<{ label: string; value: string }>;
  kindOptions: Array<{ label: string; value: TransactionKind }>;
  categoryFilterLabel: string | null;
  filtersActive: boolean;
  activeFilterCount: number;
  hideInvestmentRelated: boolean;
}>();

const emit = defineEmits<{
  "update:involvingAccountId": [id: string | null];
  "update:merchantId": [id: string | null];
  "update:kinds": [values: TransactionKind[] | null];
  "update:hideInvestmentRelated": [value: boolean];
  clearCategory: [];
  reset: [];
}>();

const themeVars = useThemeVars();
const mobileFiltersOpen = ref(false);

const badgeStyle = computed(() => ({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  minWidth: "18px",
  height: "18px",
  marginLeft: "6px",
  padding: "0 5px",
  borderRadius: "999px",
  backgroundColor: themeVars.value.primaryColor,
  color: "#fff",
  fontSize: "11px",
  lineHeight: "18px",
}));

const chevronStyle = computed(() => ({
  marginLeft: "4px",
  transition: "transform 0.2s",
  transform: mobileFiltersOpen.value ? "rotate(180deg)" : "rotate(0deg)",
}));
</script>

<template>
  <div :class="filterBarRow">
    <NButton
      v-if="props.isMobile"
      size="small"
      :class="touchTarget"
      style="order: 0"
      data-testid="mobile-filter-toggle"
      :aria-expanded="mobileFiltersOpen"
      @click="mobileFiltersOpen = !mobileFiltersOpen"
    >
      {{ t("transactions.filter.toggle") }}
      <span
        v-if="props.activeFilterCount > 0"
        data-testid="mobile-filter-badge"
        :style="badgeStyle"
        >{{ props.activeFilterCount }}</span
      >
      <NIcon :style="chevronStyle"><ChevronDown /></NIcon>
    </NButton>

    <div
      v-show="!props.isMobile || mobileFiltersOpen"
      :data-testid="props.isMobile ? 'mobile-filters-body' : undefined"
      :class="props.isMobile ? filterControlsMobileBody : filterControlsContents"
    >
      <PinyinSelect
        :value="props.involvingAccountId"
        :options="props.accountOptions"
        :placeholder="t('transactions.filter.account')"
        clearable
        style="width: 160px; order: 0"
        @update:value="(v: string | null) => emit('update:involvingAccountId', v)"
      />
      <PinyinSelect
        :value="props.merchantId"
        :options="props.merchantOptions"
        :placeholder="t('transactions.filter.merchant')"
        clearable
        style="width: 160px; order: 0"
        @update:value="(v: string | null) => emit('update:merchantId', v)"
      />
      <AppSelect
        :value="props.kinds"
        :options="props.kindOptions"
        :placeholder="t('transactions.filter.kind')"
        multiple
        clearable
        :max-tag-count="1"
        style="width: 160px; order: 0"
        @update:value="(v: TransactionKind[] | null) => emit('update:kinds', v)"
      />
      <span :class="props.isMobile ? switchLabelTouch : switchLabel" style="order: 3">
        <NSwitch
          size="small"
          :value="props.hideInvestmentRelated"
          :aria-label="t('transactions.filter.hideInvestmentRelated')"
          @update:value="(v: boolean) => emit('update:hideInvestmentRelated', v)"
        />
        <span>{{ t("transactions.filter.hideInvestmentRelated") }}</span>
      </span>
    </div>

    <NTag
      v-if="props.categoryFilterLabel !== null"
      closable
      size="small"
      :style="{ order: props.isMobile ? 4 : 1 }"
      data-testid="category-filter-chip"
      :aria-label="t('transactions.filter.clearCategory')"
      @close="emit('clearCategory')"
    >
      {{ t("transactions.filter.category") }}: {{ props.categoryFilterLabel }}
    </NTag>

    <NButton
      size="tiny"
      quaternary
      type="primary"
      :class="props.isMobile ? [touchTarget, 'touch-hit-area'] : undefined"
      :style="{ order: 1 }"
      :disabled="!props.filtersActive"
      @click="emit('reset')"
    >
      {{ t("transactions.filter.clear") }}
    </NButton>

    <span v-if="!props.isMobile" :class="filterSpacer" />

    <div v-if="!props.isMobile" style="display: contents">
      <div style="display: inline-flex; align-items: center; gap: 8px; order: 4">
        <slot name="desktop-actions" />
      </div>
    </div>

    <div
      :style="{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '8px',
        order: props.isMobile ? 2 : 5,
      }"
    >
      <slot name="trailing" />
    </div>
  </div>
</template>
