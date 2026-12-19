<script setup lang="ts">
import { computed } from "vue";
import { NButton, NSpace, NText } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import { t } from "@ledger/i18n";
import { useAppUpdate } from "@/composables/useAppUpdate";

const { updatedInfo, updatedOpen, dismissUpdated, openReleasePage } = useAppUpdate();

const title = computed(() =>
  updatedInfo.value === null
    ? t("settings.update.updatedTitleFallback")
    : t("settings.update.updatedTitle", { version: updatedInfo.value.version }),
);

const notePoints = computed<string[]>(() => {
  const raw = updatedInfo.value?.notes ?? "";
  return raw
    .split("\n")
    .map((line) =>
      line
        .trim()
        .replace(/^[-*•]\s*/, "")
        .replace(/^\d+[.)、]\s*/, ""),
    )
    .filter((line) => line !== "");
});

function onUpdateShow(value: boolean): void {
  if (!value) dismissUpdated();
}
</script>

<template>
  <AppModal
    :show="updatedOpen"
    preset="card"
    :title="title"
    card-size="md"
    @update:show="onUpdateShow"
  >
    <NSpace v-if="updatedInfo" vertical :size="12">
      <template v-if="notePoints.length > 0">
        <ul data-testid="updated-notes" style="margin: 0; padding-left: 1.25rem">
          <li v-for="(point, index) in notePoints" :key="index">{{ point }}</li>
        </ul>
      </template>
      <template v-else>
        <NText data-testid="updated-version-only">{{ t("settings.update.updatedNoNotes") }}</NText>
      </template>
      <NSpace justify="end" :size="8">
        <NButton
          v-if="notePoints.length === 0"
          data-testid="updated-open-release-page"
          @click="openReleasePage"
        >
          {{ t("settings.update.openReleasePage") }}
        </NButton>
        <NButton type="primary" data-testid="updated-confirm-btn" @click="dismissUpdated">
          {{ t("settings.update.updatedConfirm") }}
        </NButton>
      </NSpace>
    </NSpace>
  </AppModal>
</template>
