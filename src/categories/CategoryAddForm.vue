<script setup lang="ts">
import { errorMessage } from "@ledger/utils/errors";
import { computed, ref } from "vue";
import { NButton, NForm, NFormItem, NInput, NSpace, NText, useMessage } from "naive-ui";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import { api } from "@ledger/api";
import { useReferenceStore } from "@/stores/reference";
import { t } from "@ledger/i18n";
import type { CategoryInput, CategoryKind } from "@ledger/types";
import { useWindowTier } from "@ledger/window-tier";

const props = defineProps<{ kind: CategoryKind }>();

const reference = useReferenceStore();
const message = useMessage();
const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const name = ref("");
const parentId = ref<string>("");
const icon = ref("");

const parentOptions = computed(() => [
  { label: t("settings.categories.form.parentNone"), value: "" },
  ...reference.rootCategories
    .filter((c) => c.kind === props.kind)
    .map((c) => ({ label: c.name, value: c.id })),
]);

async function addCategory() {
  if (!name.value.trim()) {
    message.warning(t("settings.categories.msg.nameRequired"));
    return;
  }
  const parent_id: string | null = parentId.value || null;
  if (parent_id != null) {
    const parent = reference.categoryMap.get(parent_id);
    if (!parent) {
      message.warning(t("settings.categories.msg.parentMissing"));
      return;
    }
    if (parent.kind !== props.kind) {
      message.warning(t("settings.categories.msg.parentKindMismatch"));
      return;
    }
    if (parent.parent_id != null) {
      message.warning(t("settings.categories.msg.parentMustBeRoot"));
      return;
    }
  }
  const input: CategoryInput = {
    name: name.value,
    kind: props.kind,
    parent_id,
    icon: icon.value || null,
  };
  try {
    await api.createCategory(input);
    message.success(t("settings.categories.msg.added"));
    name.value = "";
    parentId.value = "";
    icon.value = "";
  } catch (e) {
    message.error(t("settings.categories.msg.addFailed", { msg: errorMessage(e) }));
  }
}
</script>

<template>
  <NSpace vertical :size="4">
    <NForm
      :inline="!isMobileTier"
      :label-placement="isMobileTier ? 'top' : 'left'"
      :show-feedback="false"
      size="small"
      :style="isMobileTier ? { display: 'flex', flexDirection: 'column', gap: '12px' } : undefined"
    >
      <NFormItem :label="t('settings.categories.form.name')">
        <NInput
          v-model:value="name"
          :placeholder="t('settings.categories.form.namePlaceholder')"
          :style="isMobileTier ? { width: '100%' } : { width: '140px' }"
          @keyup.enter="addCategory"
        />
      </NFormItem>
      <NFormItem :label="t('settings.categories.form.parent')">
        <PinyinSelect
          v-model:value="parentId"
          :options="parentOptions"
          :style="isMobileTier ? { width: '100%' } : { width: '140px' }"
        />
      </NFormItem>
      <NFormItem :label="t('settings.categories.form.icon')">
        <NInput
          v-model:value="icon"
          :placeholder="t('settings.categories.form.iconPlaceholder')"
          :style="isMobileTier ? { width: '100%' } : { width: '140px' }"
          @keyup.enter="addCategory"
        />
      </NFormItem>
      <NButton type="primary" @click="addCategory">{{ t("settings.categories.form.add") }}</NButton>
    </NForm>
    <NText depth="3" style="font-size: 12px">{{ t("settings.categories.form.iconHint") }}</NText>
  </NSpace>
</template>
