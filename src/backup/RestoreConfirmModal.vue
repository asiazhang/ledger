<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { NAlert, NButton, NFormItem, NInput, NSpace, NText } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import { t } from "@ledger/i18n";
import { errorMessage, errorCodeOf } from "@ledger/utils/errors";
import {
  BACKUP_PASSPHRASE_REQUIRED,
  restoreCrossModeWarningKey,
  type RestoreIntent,
} from "@/backup/useBackup";

const props = defineProps<{
  intent: RestoreIntent | null;
  seq: number;
  onConfirm: (passphrase: string) => Promise<void>;
}>();

const emit = defineEmits<{ close: [] }>();

const passphrase = ref("");
const submitting = ref(false);
const error = ref<string | null>(null);
const passphraseRevealedByError = ref(false);

watch(
  () => props.seq,
  () => {
    passphrase.value = "";
    error.value = null;
    passphraseRevealedByError.value = false;
  },
);

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

const schemaCompat = computed(() => {
  const backup = props.intent?.backupSchemaVersion ?? null;
  const expected = props.intent?.expectedSchemaVersion ?? null;
  if (backup === null || expected === null) return "unknown" as const;
  if (backup > expected) return "newer" as const;
  if (backup < expected) return "older" as const;
  return "same" as const;
});

const canSubmit = computed(
  () =>
    !submitting.value &&
    schemaCompat.value !== "newer" &&
    (!showPassphrase.value || passphrase.value.length > 0),
);

const warningText = computed(() => {
  if (!props.intent) return "";
  const key = restoreCrossModeWarningKey(
    props.intent.backupEncrypted,
    props.intent.currentEncrypted,
  );
  return key ? t(key) : "";
});

const contextPassphrase = computed(() => props.intent?.contextPassphrase ?? "");
const hasContextPassphrase = computed(() => contextPassphrase.value.length > 0);

const needsPassphrase = computed(() => props.intent?.backupEncrypted ?? false);
const showPassphrase = computed(
  () => (needsPassphrase.value && !hasContextPassphrase.value) || passphraseRevealedByError.value,
);
async function confirm() {
  if (!canSubmit.value || !props.intent) return;
  submitting.value = true;
  error.value = null;
  const attempt = showPassphrase.value ? passphrase.value : contextPassphrase.value;
  try {
    await props.onConfirm(attempt);
  } catch (e) {
    error.value = errorMessage(e);
    if (needsPassphrase.value || errorCodeOf(e) === BACKUP_PASSPHRASE_REQUIRED) {
      passphraseRevealedByError.value = true;
    }
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <AppModal
    :show="intent !== null"
    preset="card"
    card-size="md"
    :title="t('settings.data.msg.restoreConfirmTitle')"
    @update:show="
      (v: boolean) => {
        if (!v) emit('close');
      }
    "
  >
    <NSpace vertical :size="12">
      <NText depth="3" style="white-space: pre-line">
        {{ t("settings.data.msg.restoreConfirm") }}
      </NText>

      <NSpace vertical :size="4" data-testid="restore-preview">
        <NText strong>{{ t("settings.data.msg.restorePreviewTitle") }}</NText>
        <NText depth="3" style="font-size: 12px" data-testid="restore-preview-time">
          {{
            intent?.backupCreatedAt
              ? t("settings.data.msg.restorePreviewTime", { time: intent.backupCreatedAt })
              : t("settings.data.msg.restorePreviewMetaMissing")
          }}
        </NText>
        <NText
          v-if="intent?.backupSchemaVersion != null"
          depth="3"
          style="font-size: 12px"
          data-testid="restore-preview-schema"
        >
          {{
            t("settings.data.msg.restorePreviewSchema", {
              schema: intent.backupSchemaVersion,
              expected: intent.expectedSchemaVersion ?? "?",
            })
          }}
        </NText>
        <NText
          v-if="intent?.backupDeviceId"
          depth="3"
          style="font-size: 12px"
          data-testid="restore-preview-device"
        >
          {{ t("settings.data.msg.restorePreviewDevice", { device: intent.backupDeviceId }) }}
        </NText>
        <NText
          v-if="intent?.backupAppVersion"
          depth="3"
          style="font-size: 12px"
          data-testid="restore-preview-app-version"
        >
          {{
            t("settings.data.msg.restorePreviewAppVersion", { version: intent.backupAppVersion })
          }}
        </NText>
        <NText
          v-if="intent?.backupSizeBytes != null"
          depth="3"
          style="font-size: 12px"
          data-testid="restore-preview-size"
        >
          {{
            t("settings.data.msg.restorePreviewSize", { size: formatSize(intent.backupSizeBytes) })
          }}
        </NText>
      </NSpace>
      <NAlert
        v-if="schemaCompat === 'newer'"
        type="error"
        :show-icon="true"
        data-testid="restore-preview-incompatible"
      >
        {{ t("settings.data.msg.restorePreviewNewer") }}
      </NAlert>
      <NAlert
        v-else-if="schemaCompat === 'older'"
        type="info"
        :show-icon="true"
        data-testid="restore-preview-upgrade"
      >
        {{ t("settings.data.msg.restorePreviewOlder") }}
      </NAlert>

      <NAlert
        v-if="warningText"
        type="warning"
        :show-icon="true"
        :title="t('settings.data.msg.restoreCrossModeWarnTitle')"
      >
        {{ warningText }}
      </NAlert>

      <NFormItem v-if="showPassphrase" :label="t('settings.data.msg.restorePassphraseLabel')">
        <NInput
          v-model:value="passphrase"
          type="password"
          show-password-on="click"
          :placeholder="t('settings.data.msg.restorePassphraseHint')"
          :disabled="submitting"
          data-testid="restore-passphrase"
          @keyup.enter="confirm"
        />
      </NFormItem>

      <NText v-if="error" type="error">{{ error }}</NText>

      <NSpace justify="end">
        <NButton :disabled="submitting" data-testid="restore-cancel" @click="emit('close')">
          {{ t("settings.data.msg.restoreCancel") }}
        </NButton>
        <NButton
          type="error"
          :loading="submitting"
          :disabled="!canSubmit"
          data-testid="restore-confirm"
          @click="confirm"
        >
          {{ t("settings.data.msg.restoreConfirmAction") }}
        </NButton>
      </NSpace>
    </NSpace>
  </AppModal>
</template>
