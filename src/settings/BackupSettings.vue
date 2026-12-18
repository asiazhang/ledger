<script setup lang="ts">
import { computed, h, ref, watch } from "vue";
import {
  NAlert,
  NButton,
  NCard,
  NDataTable,
  NIcon,
  NInputNumber,
  NSpace,
  NSwitch,
  NTag,
  NText,
} from "naive-ui";
import { LockClosedOutline } from "@vicons/ionicons5";
import { useAppStore } from "@/stores/app";
import { useBackup } from "@/backup/useBackup";
import { t } from "@ledger/i18n";
import AppDangerConfirmModal from "@ledger/ui-kit/AppDangerConfirmModal.vue";
import RestoreConfirmModal from "@/backup/RestoreConfirmModal.vue";
import { SETTINGS_CARD_STACK_CLASS } from "@/settings/settings-layout.css.ts";

const store = useAppStore();

const {
  backingUp,
  restoring,
  lastBackup,
  backups,
  pruning,
  backupRows,
  restoreIntent,
  restoreSeq,
  closeRestore,
  confirmRestore,
  pickBackupDir,
  clearBackupDir,
  clearConfirmShow,
  requestClearBackupDir,
  cancelClearBackupDir,
  onBackupMaxCountChange,
  manualPrune,
  pruneConfirmShow,
  pruneExcess,
  confirmPrune,
  cancelPrune,
  backupOnce,
  backupAs,
  pickRestore,
  revealInFinder,
  copyLastBackupPath,
  autoBackupEnabled,
  autoBackupLastText,
  autoBackupFailing,
  autoBackupFailures,
  toggleAutoBackup,
  refreshing,
  refreshList,
} = useBackup();

const BACKUP_PAGE_SIZE = 10;
const currentPage = ref(1);

const maxPage = computed(() => Math.max(1, Math.ceil(backups.value.length / BACKUP_PAGE_SIZE)));
watch(maxPage, (max) => {
  if (currentPage.value > max) currentPage.value = max;
});

const pagination = computed(() => ({
  page: currentPage.value,
  pageSize: BACKUP_PAGE_SIZE,
  onChange: (next: number) => {
    currentPage.value = next;
  },
}));

const backupColumns = [
  { title: () => t("settings.data.backup.columns.fileName"), key: "file_name" },
  { title: () => t("settings.data.backup.columns.source"), key: "source_text", width: 70 },
  {
    title: () => t("settings.data.backup.columns.device"),
    key: "source_device_text",
    width: 120,
    render: (row: { source_device_id: string | null; source_device_text: string }) =>
      h(
        NTag,
        {
          size: "small",
          bordered: false,
          type: row.source_device_id == null ? "warning" : "default",
          title: row.source_device_text,
        },
        { default: () => row.source_device_text },
      ),
  },
  {
    title: () => t("settings.data.backup.columns.encrypted"),
    key: "encrypted",
    width: 56,
    render: (row: { encrypted: boolean }) =>
      row.encrypted
        ? h(
            NIcon,
            { title: t("settings.data.backup.encryptedLabel") },
            { default: () => h(LockClosedOutline) },
          )
        : null,
  },
  { title: () => t("settings.data.backup.columns.size"), key: "size_text", width: 100 },
  { title: () => t("settings.data.backup.columns.time"), key: "created_at", width: 160 },
  {
    title: () => t("settings.data.backup.columns.actions"),
    key: "actions",
    width: 120,
    render: (row: { file_name: string; path: string }) =>
      h(
        NButton,
        {
          size: "tiny",
          "data-testid": `backup-reveal-${row.file_name}`,
          onClick: () => revealInFinder(row.path),
        },
        { default: () => t("settings.data.backup.revealInFinder") },
      ),
  },
];
</script>

<template>
  <!-- 卡片顺序（issue #651）：备份（动作）→ 备份目录 → 自动备份 → 备份文件列表 → 恢复，
       最常用的一键备份免滚动直达。单列，卡片随窗口宽度铺满内容区（issue #651 修订）。 -->
  <div>
    <div :class="SETTINGS_CARD_STACK_CLASS">
      <NCard :title="t('settings.data.backup.backupTitle')" size="small">
        <NSpace vertical :size="12">
          <NText depth="3">
            {{ t("settings.data.backup.backupHint") }}
          </NText>
          <NSpace align="center" :size="12">
            <NButton type="primary" :loading="backingUp" @click="backupOnce">{{
              t("settings.data.backup.backupOnce")
            }}</NButton>
            <NButton :loading="backingUp" @click="backupAs">{{
              t("settings.data.backup.backupAs")
            }}</NButton>
          </NSpace>
          <NSpace v-if="lastBackup" align="center" :size="8">
            <NText type="success" style="word-break: break-all">
              {{ t("settings.data.backup.lastBackup") }}{{ lastBackup }}
            </NText>
            <!-- 复制完整路径（issue #653）：展示文案含大小括注，复制的是原始完整路径 -->
            <NButton size="small" data-testid="copy-last-backup-path" @click="copyLastBackupPath">
              {{ t("settings.data.backup.copyPath") }}
            </NButton>
          </NSpace>
        </NSpace>
      </NCard>

      <NCard :title="t('settings.data.backup.dirTitle')" size="small">
        <NSpace vertical :size="12">
          <NText depth="3">
            {{ t("settings.data.backup.dirHint") }}
          </NText>
          <NSpace align="center" :size="12">
            <NText style="word-break: break-all">
              {{ store.backupDir || t("settings.data.backup.dirUnset") }}
            </NText>
            <NButton size="small" @click="pickBackupDir">
              {{
                store.backupDir
                  ? t("settings.data.backup.changeDir")
                  : t("settings.data.backup.chooseDir")
              }}
            </NButton>
            <NButton
              v-if="store.backupDir"
              size="small"
              quaternary
              type="error"
              data-testid="backup-clear-dir"
              @click="requestClearBackupDir"
            >
              {{ t("settings.data.backup.clear") }}
            </NButton>
          </NSpace>
          <NSpace align="center" :size="12">
            <NText>{{ t("settings.data.backup.keepLimitLabel") }}</NText>
            <NInputNumber
              :value="store.backupMaxCount"
              :min="1"
              :max="100"
              :update-value-on-input="false"
              style="max-width: 120px"
              @update:value="onBackupMaxCountChange"
            />
            <NText depth="3">{{ t("settings.data.backup.keepLimitSuffix") }}</NText>
            <NText depth="3" data-testid="backup-keep-limit-hint">{{
              t("settings.data.backup.keepLimitAutoSaveHint")
            }}</NText>
          </NSpace>
        </NSpace>
      </NCard>

      <NCard :title="t('settings.data.backup.autoTitle')" size="small">
        <NSpace vertical :size="12">
          <NSpace align="center" :size="12">
            <NSwitch
              :value="autoBackupEnabled"
              :disabled="!store.backupDir"
              data-testid="auto-backup-switch"
              @update:value="toggleAutoBackup"
            />
            <NText>{{ t("settings.data.backup.autoSwitchLabel") }}</NText>
          </NSpace>
          <NText depth="3">{{ t("settings.data.backup.autoLast") }}{{ autoBackupLastText }}</NText>
          <!-- 连续失败提示（issue #1456）：安全网静默停摆必须可见；是否提示由
               后端阈值判定，成功备份后随信号刷新自动消失，不升级为阻塞弹窗。 -->
          <NAlert
            v-if="autoBackupFailing"
            type="error"
            :show-icon="true"
            data-testid="auto-backup-failure-alert"
          >
            {{ t("settings.data.backup.autoFailures", { n: autoBackupFailures }) }}
          </NAlert>
          <NText v-if="!store.backupDir" type="warning">
            {{ t("settings.data.backup.autoNeedDir") }}
          </NText>
        </NSpace>
      </NCard>

      <NCard :title="t('settings.data.backup.listTitle')" size="small">
        <!-- 手动刷新（issue #651）：文件管理器手动增删文件后使列表与磁盘一致。 -->
        <template #header-extra>
          <NButton
            size="small"
            :loading="refreshing"
            data-testid="backup-list-refresh"
            @click="refreshList"
          >
            {{ t("settings.data.backup.refresh") }}
          </NButton>
        </template>
        <NSpace vertical :size="12">
          <!-- 备份按账本分域（issue #836）：列表只呈现当前账本的产物。 -->
          <NText depth="3">{{ t("settings.data.backup.listHint") }}</NText>
          <NSpace align="center" justify="space-between" style="width: 100%">
            <NText depth="3">{{
              t("settings.data.backup.count", { n: backups.length, max: store.backupMaxCount })
            }}</NText>
            <NButton
              size="small"
              type="warning"
              secondary
              :disabled="backups.length === 0 || pruning"
              :loading="pruning"
              @click="manualPrune"
            >
              {{ t("settings.data.backup.pruneNow") }}
            </NButton>
          </NSpace>
          <NDataTable
            :columns="backupColumns"
            :data="backupRows"
            :bordered="false"
            size="small"
            :pagination="pagination"
            :paginate-single-page="false"
            :empty="
              store.backupDir
                ? t('settings.data.backup.emptyWithDir')
                : t('settings.data.backup.emptyNoDir')
            "
          />
        </NSpace>
      </NCard>

      <NCard :title="t('settings.data.backup.restoreTitle')" size="small">
        <!-- 破坏性警示升为显著警示块（issue #651 / ADR-0078 决策 4）：入口按钮降为
             default 形态，红色语义由警示块与恢复确认弹窗承载；恢复前安全备份＋
             确认弹窗双闸不变。 -->
        <NSpace vertical :size="12">
          <NAlert type="error" :show-icon="true">
            {{ t("settings.data.backup.restoreHintBefore")
            }}<strong>{{ t("settings.data.backup.restoreHintStrong") }}</strong
            >{{ t("settings.data.backup.restoreHintAfter") }}
          </NAlert>
          <NButton :loading="restoring" @click="pickRestore">{{
            t("settings.data.backup.restoreButton")
          }}</NButton>
        </NSpace>
      </NCard>
    </div>

    <!-- 恢复确认弹窗（issue #572）：跨模式警告 + 密文备份主口令，失败可就地重试 -->
    <RestoreConfirmModal
      :intent="restoreIntent"
      :seq="restoreSeq"
      :on-confirm="confirmRestore"
      @close="closeRestore"
    />

    <AppDangerConfirmModal
      level="warning"
      v-model:show="clearConfirmShow"
      :title="t('settings.data.backup.clearConfirmTitle')"
      :strong-warning="t('settings.data.backup.clearConfirmStrong')"
      :detail="t('settings.data.backup.clearConfirmDetail')"
      :confirm-text="t('settings.data.backup.clearConfirmOk')"
      :cancel-text="t('settings.data.backup.clearConfirmCancel')"
      :on-confirm="clearBackupDir"
      :on-cancel="cancelClearBackupDir"
    />
    <!-- 手动清理确认弹窗（issue #652 / ADR-0078）：warning 级——删除的是可再生
         备份产物（有兜底），待删数量与不可恢复后果显式呈现；取消零副作用 -->
    <AppDangerConfirmModal
      level="warning"
      v-model:show="pruneConfirmShow"
      :title="t('settings.data.msg.pruneConfirmTitle')"
      :strong-warning="t('settings.data.msg.pruneConfirmStrong', { n: pruneExcess })"
      :detail="t('settings.data.msg.pruneConfirmDetail')"
      :confirm-text="t('settings.data.msg.pruneConfirmOk')"
      :cancel-text="t('settings.data.msg.pruneConfirmCancel')"
      :submitting="pruning"
      :on-confirm="confirmPrune"
      :on-cancel="cancelPrune"
    />
  </div>
</template>
