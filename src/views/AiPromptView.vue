<script setup lang="ts">
import { errorMessage } from "@ledger/utils/errors";
import { onMounted, ref } from "vue";
import { NAlert, NButton, NCard, NSpace, NText, useMessage } from "naive-ui";
import { api } from "@ledger/api";
import { t } from "@ledger/i18n";
import { promptBody } from "./AiPromptView.css.ts";

const message = useMessage();
const prompt = ref("");
const loading = ref(true);
const loadError = ref<string | null>(null);

async function loadPrompt() {
  loading.value = true;
  loadError.value = null;
  try {
    prompt.value = await api.getAiPrompt();
  } catch (e) {
    loadError.value = errorMessage(e);
    message.error(t("ai.msg.loadFailed", { msg: errorMessage(e) }));
  } finally {
    loading.value = false;
  }
}

onMounted(() => {
  void loadPrompt();
});

async function copyPrompt() {
  try {
    await navigator.clipboard.writeText(prompt.value);
    message.success(t("ai.msg.copied"));
  } catch (e) {
    message.error(t("ai.msg.copyFailed", { msg: errorMessage(e) }));
  }
}
</script>

<template>
  <NSpace vertical :size="16">
    <NCard :title="t('ai.title')" :bordered="false">
      <template #header-extra>
        <NSpace align="center" :size="8">
          <NText v-if="!prompt && !loading" depth="3" style="font-size: 12px">
            {{ t("ai.copyDisabledReason") }}
          </NText>
          <NButton size="small" type="primary" :disabled="!prompt" @click="copyPrompt">
            {{ t("ai.copy") }}
          </NButton>
        </NSpace>
      </template>
      <NSpace vertical :size="8">
        <NText depth="3" style="font-size: 13px">
          {{ t("ai.description") }}
        </NText>
        <NText depth="3" style="font-size: 13px">{{ t("ai.steps") }}</NText>
        <NText depth="3" style="font-size: 13px">{{ t("ai.idempotency") }}</NText>
        <NText depth="3" style="font-size: 13px">{{ t("ai.connectionHint") }}</NText>
        <NAlert v-if="loadError" type="warning" :bordered="false">
          <NSpace align="center" :size="8">
            <span>{{ loadError }}</span>
            <NButton
              size="tiny"
              quaternary
              type="warning"
              data-testid="ai-prompt-retry"
              @click="loadPrompt"
            >
              {{ t("common.retry") }}
            </NButton>
          </NSpace>
        </NAlert>
        <!-- class 来自旁路样式文件（issue #888 试点）：原 scoped 样式块已迁出删除 -->
        <pre
          v-if="prompt || loading"
          :class="promptBody"
          tabindex="0"
          :aria-label="t('ai.promptBody')"
          data-testid="prompt-body"
          >{{ prompt || t("ai.loading") }}</pre>
      </NSpace>
    </NCard>
  </NSpace>
</template>
