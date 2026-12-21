<script setup lang="ts">
import { ref, watch } from "vue";
import { NButton, NForm, NFormItem, NInput, NSpace, NText, useMessage } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import { api } from "@ledger/api";
import { errorMessage } from "@ledger/utils/errors";
import { t } from "@ledger/i18n";
import type { Merchant, MerchantUpdateInput } from "@ledger/types";

const props = defineProps<{
  show: boolean;
  merchant: Merchant | null;
}>();
const emit = defineEmits<{ "update:show": [value: boolean] }>();

const message = useMessage();

const editName = ref("");

watch(
  () => [props.show, props.merchant],
  () => {
    if (!props.show || !props.merchant) return;
    editName.value = props.merchant.name;
  },
  { immediate: true },
);

const saving = ref(false);

async function saveEdit() {
  if (saving.value) return;
  const m = props.merchant;
  if (!m) return;
  const name = editName.value.trim();
  if (!name) {
    message.warning(t("settings.merchants.msg.nameRequired"));
    return;
  }
  const input: MerchantUpdateInput = { name };
  saving.value = true;
  try {
    await api.updateMerchant(m.id, input);
    message.success(t("settings.merchants.msg.updated"));
    emit("update:show", false);
  } catch (e) {
    message.error(t("settings.merchants.msg.updateFailed", { msg: errorMessage(e) }));
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <!-- 卡片外观走 AppModal 对话框排版规范（spec #630）：sm 档 + 默认无边框；
       按钮行右对齐单主键（轻量单字段编辑保留无取消键语义，issue #637）。 -->
  <AppModal
    :show="show"
    :title="t('settings.merchants.editModal.title')"
    preset="card"
    card-size="sm"
    @update:show="(v: boolean) => emit('update:show', v)"
  >
    <NForm label-placement="left" :show-feedback="false" size="small">
      <!-- 行距由 NSpace 12 统一提供（对话框排版规范，issue #699）：NFormItem 默认零行距 -->
      <NSpace vertical :size="12">
        <NFormItem :label="t('settings.merchants.form.name')">
          <NInput
            v-model:value="editName"
            :placeholder="t('settings.merchants.form.namePlaceholder')"
          />
        </NFormItem>
        <NText depth="3" style="font-size: 12px">
          {{ t("settings.merchants.editModal.renameHint") }}
        </NText>
        <NSpace justify="end">
          <NButton type="primary" :loading="saving" :disabled="saving" @click="saveEdit">{{
            t("settings.merchants.form.save")
          }}</NButton>
        </NSpace>
      </NSpace>
    </NForm>
  </AppModal>
</template>
