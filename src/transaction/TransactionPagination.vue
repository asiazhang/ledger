<script setup lang="ts">
import { t } from "@ledger/i18n";
import { NPagination, useThemeVars } from "naive-ui";
import { PAGE_SIZE_OPTIONS } from "@ledger/utils/pagination";
import type { InputMode } from "@/composables/useInputMode";
import {
  paginationHint,
  paginationMobile,
  paginationRow,
  paginationTotal,
} from "./transaction-list-chrome.css.ts";

const props = defineProps<{
  page: number;
  pageSize: number;
  total: number;
  isMobile: boolean;
  inputMode: InputMode;
}>();

const emit = defineEmits<{
  "update:page": [page: number];
  "update:pageSize": [size: number];
}>();

const themeVars = useThemeVars();
</script>

<template>
  <div :class="props.isMobile ? undefined : paginationRow">
    <NPagination
      :page="props.page"
      :page-size="props.pageSize"
      :item-count="props.total"
      :page-sizes="PAGE_SIZE_OPTIONS"
      show-size-picker
      :simple="props.isMobile"
      :show-quick-jumper="!props.isMobile"
      :class="props.isMobile ? paginationMobile : undefined"
      @update:page="(p: number) => emit('update:page', p)"
      @update:page-size="(s: number) => emit('update:pageSize', s)"
    >
      <template #prefix>
        <span :class="paginationTotal">{{ t("transactions.list.total", { n: props.total }) }}</span>
      </template>
      <template #suffix>
        <span
          v-if="props.inputMode === 'pointer'"
          :class="paginationHint"
          :style="{ color: themeVars.textColor3 }"
        >
          {{ t("transactions.list.paginationHint") }}
        </span>
      </template>
    </NPagination>
  </div>
</template>
