<script setup lang="ts">
import { errorMessage } from "@ledger/utils/errors";
import { computed, ref, watch } from "vue";
import { NButton, NForm, NFormItem, NInput, NSpace, NText, useMessage } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import PinyinSelect from "@ledger/ui-kit/PinyinSelect.vue";
import { api } from "@ledger/api";
import { useReferenceStore } from "@/stores/reference";
import { t } from "@ledger/i18n";
import type { Category, CategoryUpdateInput } from "@ledger/types";

const props = defineProps<{
  show: boolean;
  category: Category | null;
}>();
const emit = defineEmits<{ "update:show": [value: boolean] }>();

const reference = useReferenceStore();
const message = useMessage();

const editName = ref("");
const editIcon = ref("");
const editParentId = ref<string>("");

const editParentOptions = computed(() => [
  { label: t("settings.categories.form.parentNone"), value: "" },
  ...reference.rootCategories
    .filter((c) => c.kind === props.category?.kind)
    .map((c) => ({ label: c.name, value: c.id })),
]);

watch(
  () => [props.show, props.category],
  () => {
    if (!props.show || !props.category) return;
    editName.value = props.category.name;
    editIcon.value = props.category.icon ?? "";
    editParentId.value = props.category.parent_id ?? "";
  },
);

async function saveEdit() {
  const cat = props.category;
  if (!cat) return;
  if (!editName.value.trim()) {
    message.warning(t("settings.categories.msg.nameRequired"));
    return;
  }
  const input: CategoryUpdateInput = {
    name: editName.value,
    icon: editIcon.value || null,
    parent_id: editParentId.value || null,
  };
  try {
    await api.updateCategory(cat.id, input);
    message.success(t("settings.categories.msg.updated"));
    emit("update:show", false);
  } catch (e) {
    message.error(t("settings.categories.msg.updateFailed", { msg: errorMessage(e) }));
  }
}
</script>

<template>
  <!-- 卡片外观走 AppModal 对话框排版规范（spec #630）：sm 档 + 默认无边框；
       按钮行右对齐单主键（轻量单字段编辑保留无取消键语义，issue #637）。 -->
  <AppModal
    :show="show"
    :title="t('settings.categories.editModal.title')"
    preset="card"
    card-size="sm"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <NForm label-placement="left" :show-feedback="false" size="small">
      <!-- 行距由 NSpace 12 统一提供（对话框排版规范，issue #699）：NFormItem 默认零行距 -->
      <NSpace vertical :size="12">
        <NFormItem :label="t('settings.categories.form.name')">
          <NInput
            v-model:value="editName"
            :placeholder="t('settings.categories.form.namePlaceholder')"
          />
        </NFormItem>
        <NFormItem :label="t('settings.categories.form.icon')">
          <NInput
            v-model:value="editIcon"
            :placeholder="t('settings.categories.form.iconPlaceholder')"
            style="width: 120px"
          />
        </NFormItem>
        <NText depth="3" style="font-size: 12px">{{
          t("settings.categories.form.iconHint")
        }}</NText>
        <NFormItem :label="t('settings.categories.form.parent')">
          <PinyinSelect
            v-model:value="editParentId"
            :options="editParentOptions"
            :placeholder="t('settings.categories.form.parentPlaceholder')"
            clearable
            style="width: 200px"
          />
        </NFormItem>
        <NSpace justify="end">
          <NButton type="primary" @click="saveEdit">{{
            t("settings.categories.form.save")
          }}</NButton>
        </NSpace>
      </NSpace>
    </NForm>
  </AppModal>
</template>
