<script setup lang="ts">
import { errorMessage } from "@ledger/utils/errors";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { computed, onMounted, onUnmounted, ref } from "vue";
import { NAlert, NButton, NCard, NSpace, NTag, NText, useMessage } from "naive-ui";
import { api } from "@ledger/api";
import { t } from "@ledger/i18n";
import { API_SERVER_STATUS_EVENT, type ApiServerStatus } from "@ledger/types";
import { promptBody } from "./AiPromptView.css.ts";

const DEFAULT_API_ADDRESS = "127.0.0.1:9527";

const message = useMessage();
const prompt = ref("");
const loading = ref(true);
const loadError = ref<string | null>(null);
const apiStatus = ref<ApiServerStatus | null>(null);
const statusError = ref<string | null>(null);
let unlistenStatus: UnlistenFn | null = null;
let disposed = false;
let eventReceived = false;

const displayAddress = computed(() => apiStatus.value?.address ?? DEFAULT_API_ADDRESS);

const statusKind = computed<"starting" | "running" | "locked" | "failed">(() => {
  const status = apiStatus.value;
  if (!status || status.state === "starting") return "starting";
  if (status.state === "failed") return "failed";
  if (status.locked) return "locked";
  return "running";
});

const statusTagType = computed<"info" | "success" | "warning" | "error">(() => {
  if (statusKind.value === "failed") return "error";
  if (statusKind.value === "locked") return "warning";
  if (statusKind.value === "running") return "success";
  return "info";
});

const statusLabel = computed(() => t(`ai.apiStatus.${statusKind.value}`));

const diagnosticsText = computed(() => {
  const status = apiStatus.value;
  if (!status) return "";
  if (status.state === "failed") {
    return t("ai.apiStatus.diagnosticsFailed", {
      address: status.address,
      reason: status.reason,
    });
  }
  if (status.locked) {
    return t("ai.apiStatus.diagnosticsLocked", { address: status.address });
  }
  if (status.state === "starting") {
    return t("ai.apiStatus.diagnosticsStarting", { address: status.address });
  }
  return t("ai.apiStatus.diagnosticsRunning", { address: status.address });
});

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

async function loadApiStatus() {
  statusError.value = null;
  const eventBefore = eventReceived;
  try {
    const next = await api.getApiServerStatus();
    if (disposed) return;
    if (eventReceived !== eventBefore && next.state === "starting") return;
    apiStatus.value = next;
  } catch (e) {
    if (disposed) return;
    statusError.value = errorMessage(e);
  }
}

onMounted(() => {
  void loadPrompt();
  void loadApiStatus();
  void listen<ApiServerStatus>(API_SERVER_STATUS_EVENT, (event) => {
    eventReceived = true;
    statusError.value = null;
    apiStatus.value = event.payload;
  }).then((next) => {
    if (disposed) {
      next();
      return;
    }
    unlistenStatus = next;
  });
});

onUnmounted(() => {
  disposed = true;
  unlistenStatus?.();
  unlistenStatus = null;
});

async function copyText(text: string, successKey: string) {
  try {
    await navigator.clipboard.writeText(text);
    message.success(t(successKey));
  } catch (e) {
    message.error(t("ai.msg.copyFailed", { msg: errorMessage(e) }));
  }
}

async function copyPrompt() {
  await copyText(prompt.value, "ai.msg.copied");
}

async function copyDiagnostics() {
  await copyText(diagnosticsText.value, "ai.apiStatus.diagnosticsCopied");
}
</script>

<template>
  <NSpace vertical :size="16">
    <NCard :title="t('ai.apiStatus.title')" :bordered="false" data-testid="api-server-status-card">
      <template #header-extra>
        <NSpace align="center" :size="8">
          <NText code data-testid="api-server-address">{{ displayAddress }}</NText>
          <NTag
            size="small"
            :type="statusTagType"
            :bordered="false"
            data-testid="api-server-status-badge"
          >
            {{ statusLabel }}
          </NTag>
        </NSpace>
      </template>
      <NSpace vertical :size="8">
        <NAlert v-if="statusError" type="warning" :bordered="false">
          <NSpace align="center" :size="8">
            <span>{{ t("ai.apiStatus.loadFailed", { msg: statusError }) }}</span>
            <NButton
              size="tiny"
              quaternary
              type="warning"
              data-testid="api-status-retry"
              @click="loadApiStatus"
            >
              {{ t("common.retry") }}
            </NButton>
          </NSpace>
        </NAlert>
        <NAlert
          v-else-if="apiStatus && apiStatus.state === 'failed'"
          type="error"
          :bordered="false"
          data-testid="api-server-failed-alert"
        >
          <NSpace vertical :size="6">
            <span>{{ t("ai.apiStatus.failedHint") }}</span>
            <NText code data-testid="api-server-failure-reason">
              {{ t("ai.apiStatus.reasonLabel", { reason: apiStatus.reason }) }}
            </NText>
            <NSpace :size="8">
              <NButton
                size="tiny"
                type="error"
                secondary
                data-testid="copy-api-diagnostics"
                @click="copyDiagnostics"
              >
                {{ t("ai.apiStatus.copyDiagnostics") }}
              </NButton>
              <NButton
                size="tiny"
                quaternary
                type="error"
                data-testid="api-status-refresh"
                @click="loadApiStatus"
              >
                {{ t("common.retry") }}
              </NButton>
            </NSpace>
          </NSpace>
        </NAlert>
        <NAlert
          v-else-if="statusKind === 'locked'"
          type="warning"
          :bordered="false"
          data-testid="api-server-locked-alert"
        >
          {{ t("ai.apiStatus.lockedHint") }}
        </NAlert>
        <NText v-else-if="statusKind === 'starting'" depth="3" style="font-size: 13px">
          {{ t("ai.apiStatus.startingHint") }}
        </NText>
        <NText v-else depth="3" style="font-size: 13px">
          {{ t("ai.apiStatus.runningHint") }}
        </NText>
      </NSpace>
    </NCard>

    <NCard :title="t('ai.title')" :bordered="false">
      <template #header-extra>
        <NSpace align="center" :size="8">
          <NText v-if="!prompt && !loading" depth="3" style="font-size: 12px">
            {{ t("ai.copyDisabledReason") }}
          </NText>
          <NButton
            size="small"
            type="primary"
            :disabled="!prompt"
            data-testid="ai-prompt-copy"
            @click="copyPrompt"
          >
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
