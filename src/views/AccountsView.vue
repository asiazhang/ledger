<script setup lang="ts">
import { errorMessage } from "@ledger/utils/errors";
import { centsToYuan, formatAmount, yuanToCents } from "@ledger/money";
import { computed, h, onMounted, ref } from "vue";
import { useRouter } from "vue-router";
import {
  NAlert,
  NCard,
  NButton,
  NDataTable,
  NForm,
  NFormItem,
  NIcon,
  NInput,
  NInputNumber,
  NSpace,
  NTag,
  NText,
  useMessage,
  useThemeVars,
  type DataTableColumns,
} from "naive-ui";
import { ChevronDown } from "@vicons/ionicons5";
import { api } from "@ledger/api";
import { t } from "@ledger/i18n";
import { useReferenceStore } from "@/stores/reference";
import { useAppStore } from "@/stores/app";
import { useSavingsGoalsStore } from "@/savings-goal/savingsGoals";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import AppDropdown from "@ledger/ui-kit/AppDropdown.vue";
import AppDatePicker from "@ledger/ui-kit/AppDatePicker.vue";
import AppSelect from "@ledger/ui-kit/AppSelect.vue";
import { useAppDialog } from "@/composables/useAppDialog";
import { useLoadable } from "@ledger/loadable";
import { useModalIntent } from "@ledger/modal-intent";
import { useRowContextMenu } from "@ledger/row-context-menu";
import { useTransactionModalState } from "@ledger/transaction-modal-state";
import TransactionForm from "@/transaction/TransactionForm.vue";
import { isLendingEntryKind } from "@/transaction/lending";
import type { CreateFormKind } from "@ledger/types";
import { useWindowTier } from "@ledger/window-tier";
import { buildAccountColumns } from "@/accounts/account-columns";
import { accessibleTextColor } from "@ledger/theme/accessible-color";
import { useAccountArchiveDelete } from "@/accounts/useAccountArchiveDelete";
import {
  buildAccountRowMenuOptions,
  buildArchivedAccountRowMenuOptions,
} from "@/accounts/account-row-menu";
import { creditProfile } from "@/accounts/credit-card";
import {
  filterAccountBalances,
  formatPerCurrencySummary,
  summarizeByCurrency,
} from "@/accounts/account-list-filter";
import { useReportsSessionStore } from "@/reports/reports-session";
import { accountDrilldownRoute } from "@/accounts/account-drilldown";
import { ACCOUNT_TYPES } from "@ledger/types";
import type { AccountBalance, AccountInput, AccountType, AccountUpdateInput } from "@ledger/types";

const router = useRouter();
const reference = useReferenceStore();
const appStore = useAppStore();
const savingsGoalsStore = useSavingsGoalsStore();
const message = useMessage();
const dialog = useAppDialog();
const themeVars = useThemeVars();
const balances = ref<AccountBalance[]>([]);

const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

const name = ref("");
const type = ref<AccountType>("cash");
const currencyCode = ref(appStore.defaultCurrency);
const isForeignCurrency = computed(() => currencyCode.value !== appStore.defaultCurrency);

function goCurrencySettings() {
  void router.push({ name: "settings", query: { tab: "currencies" } });
}
const initial = ref<number | null>(0);

const creditLimit = ref<number | null>(null);
const statementDay = ref<number | null>(null);
const dueDay = ref<number | null>(null);
const isCreditType = computed(() => type.value === "credit");

const typeOptions = computed(() =>
  ACCOUNT_TYPES.map((k) => ({
    label: t(`accounts.type.${k}`),
    value: k,
  })),
);
const currencyOptions = () =>
  reference.currencies.map((c) => ({ label: `${c.name} (${c.code})`, value: c.code }));

const archivedBalances = computed(() => balances.value.filter((row) => row.account.is_archived));
const normalBalances = computed(() => balances.value.filter((row) => !row.account.is_archived));

const archivedExpanded = ref(false);

const archivedChevronStyle = computed(() => ({
  transition: "transform 0.2s",
  transform: archivedExpanded.value ? "rotate(0deg)" : "rotate(-90deg)",
}));

const archivedSummary = computed(() =>
  formatPerCurrencySummary(archivedBalances.value, (code) => reference.getCurrency(code)),
);

const searchQuery = ref("");
const filterTypeValue = ref<AccountType | "">("");
const filterCurrencyValue = ref<string>("");

const filteredBalances = computed(() =>
  filterAccountBalances(normalBalances.value, {
    search: searchQuery.value,
    type: filterTypeValue.value === "" ? null : filterTypeValue.value,
    currencyCode: filterCurrencyValue.value === "" ? null : filterCurrencyValue.value,
  }),
);

const typeFilterOptions = computed(() => [
  { label: t("accounts.list.filterAllTypes"), value: "" },
  ...typeOptions.value,
]);

const currencyFilterOptions = computed(() => {
  const codes = [...new Set(normalBalances.value.map((row) => row.account.currency_code))];
  return [
    { label: t("accounts.list.filterAllCurrencies"), value: "" },
    ...codes.map((code) => {
      const currency = reference.getCurrency(code);
      return { label: currency ? `${currency.name} (${code})` : code, value: code };
    }),
  ];
});

const mainSummary = computed(() =>
  formatPerCurrencySummary(normalBalances.value, (code) => reference.getCurrency(code)),
);

const isMixedCurrency = computed(() => summarizeByCurrency(filteredBalances.value).length > 1);

const reportsSession = useReportsSessionStore();

function goBalanceSheet() {
  reportsSession.setActiveTab("balanceSheet");
  void router.push({ name: "reports" });
}

function accountTypeLabel(row: AccountBalance): string {
  return t(`accounts.type.${row.account.type}`);
}

function renderGoalTag(row: AccountBalance) {
  if (row.account.is_archived) return null;
  const goal = savingsGoalsStore.activeGoalByAccountId.get(row.account.id);
  if (!goal) return null;
  return h(
    "button",
    {
      type: "button",
      class: isMobileTier.value ? "underline-link touch-hit-area" : "underline-link",
      "data-testid": "account-goal-tag",
      "aria-label": t("savingsGoals.accounts.goalTagAria", { name: goal.name }),
      title: t("savingsGoals.accounts.goalTagAria", { name: goal.name }),
      style:
        "background: none; border: none; padding: 0; cursor: pointer; font: inherit; color: inherit;",
      onClick: () => void router.push({ name: "savingsGoals", query: { focus: goal.id } }),
    },
    [
      h(NTag, { size: "small", bordered: false }, () =>
        t("savingsGoals.accounts.goalTag", { name: goal.name }),
      ),
    ],
  );
}

const balancesRunner = useLoadable(() => api.listAccountBalances());

async function refresh() {
  const result = await balancesRunner.run();
  if (result !== null) balances.value = result;
}

const firstAccountGuideVisible = ref(false);
const lastAdjustedAccount = ref<{ id: string; name: string; type: string } | null>(null);

function goRecordTransaction() {
  void router.push({ name: "transactions" });
}

function goAccountTransactions(account: { id: string; type: string }) {
  void router.push(accountDrilldownRoute(account));
}

const creating = ref(false);
const createModalOpen = ref(false);

async function create() {
  if (creating.value) return;
  if (!name.value.trim()) {
    message.warning(t("accounts.message.nameRequired"));
    return;
  }
  const wasEmpty = balances.value.length === 0;
  creating.value = true;
  const input: AccountInput = {
    name: name.value,
    type: type.value,
    currency_code: currencyCode.value,
    initial_balance_cents: yuanToCents(initial.value ?? 0) ?? 0,
    ...(type.value === "credit"
      ? {
          credit_limit_cents:
            creditLimit.value === null ? undefined : (yuanToCents(creditLimit.value) ?? undefined),
          statement_day: statementDay.value ?? undefined,
          due_day: dueDay.value ?? undefined,
        }
      : {}),
  };
  try {
    await api.createAccount(input);
    message.success(t("accounts.message.created"));
    createModalOpen.value = false;
    name.value = "";
    initial.value = 0;
    creditLimit.value = null;
    statementDay.value = null;
    dueDay.value = null;
    await refresh();
    if (wasEmpty) firstAccountGuideVisible.value = true;
  } catch (e) {
    message.error(t("accounts.message.createFailed", { message: errorMessage(e) }));
  } finally {
    creating.value = false;
  }
}

const {
  confirmDelete,
  confirmArchive,
  restore,
  changing: archiveChanging,
} = useAccountArchiveDelete({
  dialog,
  message,
  reference,
  savingsGoalsStore,
  router,
  refresh,
});

interface AccountEditIntent {
  row: AccountBalance;
}

const {
  intent: editIntent,
  seq: editSeq,
  open: openEditIntent,
  close: closeEdit,
} = useModalIntent<AccountEditIntent>();

const editName = ref("");
const editCurrency = ref("");
const editCreditLimit = ref<number | null>(null);
const editStatementDay = ref<number | null>(null);
const editDueDay = ref<number | null>(null);
const isCreditEdit = computed(() => editIntent.value?.row.account.type === "credit");

const editCurrencyLocked = ref(false);

function openEdit(row: AccountBalance) {
  editCurrencyLocked.value = true;
  void api
    .listTransactions({ involving_account_id: row.account.id, limit: 1, page: 1, page_size: 1 })
    .then((result) => {
      if (editIntent.value?.row.account.id === row.account.id) {
        editCurrencyLocked.value = result.total > 0;
      }
    })
    .catch(() => {
      if (editIntent.value?.row.account.id === row.account.id) {
        editCurrencyLocked.value = true;
      }
    });
  editName.value = row.account.name;
  editCurrency.value = row.account.currency_code;
  editCreditLimit.value =
    row.account.credit_limit_cents == null
      ? null
      : centsToYuan(
          row.account.credit_limit_cents,
          reference.getCurrency(row.account.currency_code),
        );
  editStatementDay.value = row.account.statement_day ?? null;
  editDueDay.value = row.account.due_day ?? null;
  openEditIntent({ row });
}

const savingEdit = ref(false);

async function submitEdit() {
  if (savingEdit.value) return;
  if (!editIntent.value) return;
  if (!editName.value.trim()) {
    message.warning(t("accounts.message.nameRequired"));
    return;
  }
  savingEdit.value = true;
  try {
    const payload: AccountUpdateInput = {
      name: editName.value,
      currency_code: editCurrency.value,
    };
    if (editIntent.value.row.account.type === "credit") {
      payload.credit_limit_cents =
        editCreditLimit.value === null ? null : yuanToCents(editCreditLimit.value);
      payload.statement_day = editStatementDay.value;
      payload.due_day = editDueDay.value;
    }
    await api.updateAccount(editIntent.value.row.account.id, payload);
    message.success(t("accounts.message.saved"));
    closeEdit();
    await refresh();
  } catch (e) {
    message.error(t("accounts.message.saveFailed", { message: errorMessage(e) }));
  } finally {
    savingEdit.value = false;
  }
}

const editCredit = computed(() =>
  editIntent.value === null
    ? null
    : creditProfile(editIntent.value.row.account, editIntent.value.row.balance_cents),
);

const editCurrencyObj = computed(() =>
  editIntent.value === null
    ? undefined
    : reference.getCurrency(editIntent.value.row.account.currency_code),
);

const editUsageText = computed(() => {
  const profile = editCredit.value;
  if (profile === null) return "";
  const { usedCents, availableCents, utilizationPercent } = profile;
  if (availableCents === null || utilizationPercent === null) {
    return t("accounts.credit.usageUnset");
  }
  return t("accounts.credit.usageSummary", {
    used: formatAmount(usedCents, editCurrencyObj.value),
    available: formatAmount(availableCents, editCurrencyObj.value),
    percent: utilizationPercent,
  });
});

const editNextNodesText = computed(() => {
  const profile = editCredit.value;
  if (profile === null) return "";
  if (profile.nextStatementDate === null || profile.nextDueDate === null) {
    return t("accounts.credit.nextNodesUnset");
  }
  return t("accounts.credit.nextNodes", {
    statement: profile.nextStatementDate,
    due: profile.nextDueDate,
  });
});

interface AccountAdjustIntent {
  row: AccountBalance;
}

const {
  intent: adjustIntent,
  seq: adjustSeq,
  open: openAdjustIntent,
  close: closeAdjust,
} = useModalIntent<AccountAdjustIntent>();

const adjustTarget = ref<number | null>(null);
const adjustDate = ref<number | null>(Date.now());

function openAdjust(row: AccountBalance) {
  adjustTarget.value = null;
  adjustDate.value = Date.now();
  openAdjustIntent({ row });
}

function todayIso(): string {
  return formatLocalDate(new Date());
}

function formatLocalDate(d: Date): string {
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

const adjustTargetCents = computed(() =>
  adjustTarget.value === null ? null : yuanToCents(adjustTarget.value),
);

const adjustDelta = computed(() => {
  if (adjustIntent.value === null || adjustTargetCents.value === null) return null;
  return adjustTargetCents.value - adjustIntent.value.row.balance_cents;
});

const adjustCurrency = computed(() =>
  adjustIntent.value
    ? reference.getCurrency(adjustIntent.value.row.account.currency_code)
    : undefined,
);

const adjustDeltaText = computed(() => {
  if (adjustDelta.value === null || adjustDelta.value === 0) return "";
  const abs = formatAmount(Math.abs(adjustDelta.value), adjustCurrency.value);
  return adjustDelta.value > 0
    ? t("accounts.adjust.deltaIn", { amount: abs })
    : t("accounts.adjust.deltaOut", { amount: abs });
});

const adjusting = ref(false);

async function submitAdjust() {
  if (adjusting.value) return;
  if (!adjustIntent.value) return;
  if (adjustTargetCents.value === null || adjustDelta.value === 0) return;
  adjusting.value = true;
  try {
    await api.adjustAccountBalance(adjustIntent.value.row.account.id, {
      target_balance_cents: adjustTargetCents.value,
      date: adjustDate.value ? formatLocalDate(new Date(adjustDate.value)) : todayIso(),
    });
    lastAdjustedAccount.value = {
      id: adjustIntent.value.row.account.id,
      name: adjustIntent.value.row.account.name,
      type: adjustIntent.value.row.account.type,
    };
    message.success(t("accounts.message.adjusted"));
    closeAdjust();
    await refresh();
  } catch (e) {
    message.error(t("accounts.message.adjustFailed", { message: errorMessage(e) }));
  } finally {
    adjusting.value = false;
  }
}

interface AccountProfileIntent {
  row: AccountBalance;
}

const {
  intent: profileIntent,
  open: openProfileIntent,
  close: closeProfile,
} = useModalIntent<AccountProfileIntent>();

const profileCredit = computed(() =>
  profileIntent.value === null
    ? null
    : creditProfile(profileIntent.value.row.account, profileIntent.value.row.balance_cents),
);

const profileCurrency = computed(() =>
  profileIntent.value
    ? reference.getCurrency(profileIntent.value.row.account.currency_code)
    : undefined,
);

const profileUsageText = computed(() => {
  const profile = profileCredit.value;
  if (profile === null) return "";
  const { usedCents, availableCents, utilizationPercent } = profile;
  if (availableCents === null || utilizationPercent === null) {
    return t("accounts.credit.usageUnset");
  }
  return t("accounts.credit.usageSummary", {
    used: formatAmount(usedCents, profileCurrency.value),
    available: formatAmount(availableCents, profileCurrency.value),
    percent: utilizationPercent,
  });
});

const profileNextNodesText = computed(() => {
  const profile = profileCredit.value;
  if (profile === null) return "";
  if (profile.nextStatementDate === null || profile.nextDueDate === null) {
    return t("accounts.credit.nextNodesUnset");
  }
  return t("accounts.credit.nextNodes", {
    statement: profile.nextStatementDate,
    due: profile.nextDueDate,
  });
});

const {
  intent: txnCreateIntent,
  seq: txnCreateSeq,
  open: openTxnCreate,
  close: closeTxnCreate,
  updateCreateKind: onTxnCreateKindChange,
} = useTransactionModalState();

function txnCreateKindLabel(kind: CreateFormKind): string {
  return isLendingEntryKind(kind)
    ? t(`transactions.lending.${kind}`)
    : t(`transactions.kind.${kind}`);
}

const txnCreateTitle = computed(() => {
  const current = txnCreateIntent.value;
  return current?.type === "create"
    ? t("transactions.create.titleWithKind", { kind: txnCreateKindLabel(current.kind) })
    : t("transactions.create.title");
});

function onTxnCreated() {
  closeTxnCreate();
  void refresh();
}

const rowMenu = useRowContextMenu<AccountBalance>((key, row) => {
  if (key === "record")
    void openTxnCreate({
      type: "create",
      kind: "expense",
      preset: { accountId: row.account.id },
    });
  else if (key === "repay")
    void openTxnCreate({
      type: "create",
      kind: "transfer",
      preset: { toAccountId: row.account.id },
    });
  else if (key === "view") void router.push(accountDrilldownRoute(row.account));
  else if (key === "view-profile") openProfileIntent({ row });
  else if (key === "edit") openEdit(row);
  else if (key === "adjust-balance") openAdjust(row);
  else if (key === "archive") void confirmArchive(row);
  else if (key === "restore") void restore(row);
  else if (key === "delete") void confirmDelete(row);
});

const menuOptions = computed(() => {
  const errorColor = themeVars.value.errorColor;
  const accountType = rowMenu.state.value?.row.account.type;
  const isCredit = accountType === "credit";
  return rowMenu.state.value?.row.account.is_archived
    ? buildArchivedAccountRowMenuOptions({ errorColor, accountType, isCredit })
    : buildAccountRowMenuOptions({ errorColor, accountType, isCredit });
});

const menuShow = computed(() => rowMenu.state.value !== null);
const menuX = computed(() => rowMenu.position.value.x);
const menuY = computed(() => rowMenu.position.value.y);

const rowProps = (row: AccountBalance) => ({
  onContextmenu: (e: MouseEvent) => rowMenu.open(e, row),
});

const archivedSummaryColor = computed(() =>
  accessibleTextColor(themeVars.value.textColor3, themeVars.value.cardColor),
);

const columns = computed<DataTableColumns<AccountBalance>>(() =>
  buildAccountColumns({
    isMobile: isMobileTier.value,
    warningColor: themeVars.value.warningColor,
    subTextColor: themeVars.value.textColor3,
    surfaceColor: themeVars.value.cardColor,
    getCurrency: (code) => reference.getCurrency(code),
    accountTypeLabel,
    onOpenMenu: (e, row) => rowMenu.open(e, row),
    renderGoalTag,
  }),
);

onMounted(() => {
  void refresh();
});
</script>

<template>
  <NSpace vertical :size="16">
    <NAlert
      v-if="firstAccountGuideVisible"
      type="success"
      closable
      :title="t('accounts.nextSteps.firstTitle')"
      data-testid="accounts-first-guide"
      @close="firstAccountGuideVisible = false"
    >
      <NSpace align="center" :size="8" :wrap="true">
        <span>{{ t("accounts.nextSteps.firstBody") }}</span>
        <NButton
          size="small"
          type="primary"
          ghost
          data-testid="accounts-first-guide-transactions"
          @click="goRecordTransaction"
        >
          {{ t("accounts.nextSteps.goRecord") }}
        </NButton>
      </NSpace>
    </NAlert>
    <NAlert
      v-if="lastAdjustedAccount !== null"
      type="success"
      closable
      :title="t('accounts.nextSteps.adjustedTitle', { name: lastAdjustedAccount.name })"
      data-testid="accounts-adjusted-guide"
      @close="lastAdjustedAccount = null"
    >
      <NSpace align="center" :size="8" :wrap="true">
        <span>{{ t("accounts.nextSteps.adjustedBody") }}</span>
        <NButton
          size="small"
          type="primary"
          ghost
          data-testid="accounts-adjusted-view"
          @click="goAccountTransactions(lastAdjustedAccount)"
        >
          {{ t("accounts.nextSteps.viewAccountTransactions") }}
        </NButton>
      </NSpace>
    </NAlert>
    <!-- 新增账户表单按窗口分级分档（issue #847）：桌面档行内横排（既有布局一字
         不动）；移动档纵排堆叠（标签上置 + 控件满宽，内联横排 ≈700px 在 360dp
         屏必横向溢出），行距取 ADR-0079 决策 4 的 12px 节奏值（show-feedback 关
         闭后表单项零间距，容器 gap 单点补齐；页面级表单不在弹窗节奏守门范围）。
         「添加」主操作热区扩至 ≥48px（视觉不变）。 -->
    <NButton
      v-if="isMobileTier"
      type="primary"
      class="touch-hit-area"
      style="--touch-hit-inset: -7px -14px"
      data-testid="account-create-open"
      @click="createModalOpen = true"
    >
      + {{ t("accounts.create.title") }}
    </NButton>
    <component
      :is="isMobileTier ? AppModal : NCard"
      :title="t('accounts.create.title')"
      v-bind="
        isMobileTier
          ? {
              show: createModalOpen,
              preset: 'card',
              'card-size': 'sm',
              'display-directive': 'if',
              'onUpdate:show': (show: boolean) => (createModalOpen = show),
            }
          : { size: 'small' }
      "
    >
      <NForm
        :inline="!isMobileTier"
        :label-placement="isMobileTier ? 'top' : 'left'"
        :show-feedback="false"
        size="small"
        @submit.prevent="create"
        :style="
          isMobileTier
            ? { display: 'flex', flexDirection: 'column', gap: '12px' }
            : { flexWrap: 'wrap', rowGap: '8px' }
        "
      >
        <NFormItem :label="t('accounts.create.name')">
          <NInput
            v-model:value="name"
            :placeholder="t('accounts.create.namePlaceholder')"
            :style="isMobileTier ? { width: '100%' } : { width: '160px' }"
          />
        </NFormItem>
        <NFormItem :label="t('accounts.create.type')">
          <AppSelect
            v-model:value="type"
            :options="typeOptions"
            :style="isMobileTier ? { width: '100%' } : { width: '120px' }"
          />
        </NFormItem>
        <NText
          v-if="isMobileTier"
          depth="3"
          style="font-size: 12px; display: block"
          data-testid="account-type-hint"
        >
          {{ t(`accounts.typeHint.${type}`) }}
        </NText>
        <NFormItem :label="t('accounts.create.currency')">
          <AppSelect
            v-model:value="currencyCode"
            :options="currencyOptions()"
            :style="isMobileTier ? { width: '100%' } : { width: '140px' }"
          />
        </NFormItem>
        <NButton
          v-if="isForeignCurrency"
          text
          type="primary"
          size="small"
          data-testid="account-currency-rate-link"
          @click="goCurrencySettings"
        >
          {{ t("accounts.create.currencyRateLink") }}
        </NButton>
        <NFormItem :label="t('accounts.create.initialBalance')">
          <NInputNumber
            v-model:value="initial"
            :precision="2"
            :placeholder="
              isCreditType ? t('accounts.credit.initialBalanceCreditPlaceholder') : undefined
            "
            :style="isMobileTier ? { width: '100%' } : { width: '140px' }"
          />
        </NFormItem>
        <NText
          v-if="isMobileTier"
          depth="3"
          style="font-size: 12px; display: block"
          data-testid="account-initial-hint"
        >
          {{ t("accounts.create.initialBalanceHint") }}
        </NText>
        <!-- 信用卡档案字段（spec #1327 / ADR-0119）：仅类型选信用卡时出现；桌面档
             允许换行（三个字段入场后内联行超宽），非信用卡时布局一字不动。 -->
        <NFormItem v-if="isCreditType" :label="t('accounts.credit.limit')">
          <NInputNumber
            v-model:value="creditLimit"
            :precision="2"
            :min="0"
            :placeholder="t('accounts.credit.limitPlaceholder')"
            :style="isMobileTier ? { width: '100%' } : { width: '140px' }"
          />
        </NFormItem>
        <NFormItem v-if="isCreditType" :label="t('accounts.credit.statementDay')">
          <NInputNumber
            v-model:value="statementDay"
            :precision="0"
            :min="1"
            :max="31"
            :placeholder="t('accounts.credit.dayPlaceholder')"
            :style="isMobileTier ? { width: '100%' } : { width: '100px' }"
          />
        </NFormItem>
        <NFormItem v-if="isCreditType" :label="t('accounts.credit.dueDay')">
          <NInputNumber
            v-model:value="dueDay"
            :precision="0"
            :min="1"
            :max="31"
            :placeholder="t('accounts.credit.dayPlaceholder')"
            :style="isMobileTier ? { width: '100%' } : { width: '100px' }"
          />
        </NFormItem>
        <NButton
          type="primary"
          attr-type="submit"
          :loading="creating"
          :disabled="creating"
          :class="isMobileTier ? 'touch-hit-area' : undefined"
          :style="
            isMobileTier ? { '--touch-hit-inset': '-10px -14px', marginTop: 'auto' } : undefined
          "
          @click="create"
        >
          {{ t("accounts.create.add") }}
        </NButton>
      </NForm>
      <NText
        v-if="!isMobileTier"
        depth="3"
        style="font-size: 12px; display: block; margin-top: 8px"
        data-testid="account-type-hint"
      >
        {{ t(`accounts.typeHint.${type}`) }}
      </NText>
      <NText
        v-if="!isMobileTier"
        depth="3"
        style="font-size: 12px; display: block"
        data-testid="account-initial-hint"
      >
        {{ t("accounts.create.initialBalanceHint") }}
      </NText>
    </component>

    <NCard :title="t('accounts.list.title')" size="small">
      <NAlert
        v-if="balancesRunner.error.value"
        type="warning"
        :bordered="false"
        style="margin-bottom: 12px"
      >
        <NSpace align="center" :size="8">
          <span>{{ balancesRunner.error.value }}</span>
          <NButton
            size="tiny"
            quaternary
            type="warning"
            data-testid="accounts-retry"
            @click="refresh"
          >
            {{ t("common.retry") }}
          </NButton>
        </NSpace>
      </NAlert>
      <NSpace align="center" :size="8" :wrap="true" style="margin-bottom: 8px">
        <NInput
          v-model:value="searchQuery"
          clearable
          :placeholder="t('accounts.list.searchPlaceholder')"
          data-testid="accounts-search"
          style="width: 180px"
        />
        <AppSelect
          v-model:value="filterTypeValue"
          :options="typeFilterOptions"
          data-testid="accounts-filter-type"
          style="width: 130px"
        />
        <AppSelect
          v-model:value="filterCurrencyValue"
          :options="currencyFilterOptions"
          data-testid="accounts-filter-currency"
          style="width: 150px"
        />
        <NButton
          text
          type="primary"
          data-testid="accounts-balance-sheet-link"
          @click="goBalanceSheet"
        >
          {{ t("accounts.list.balanceSheetLink") }}
        </NButton>
      </NSpace>
      <div v-if="filteredBalances.length > 0" style="margin-bottom: 8px">
        <span data-testid="accounts-main-summary">{{ mainSummary }}</span>
        <NText
          v-if="isMixedCurrency"
          depth="3"
          style="font-size: 12px; margin-left: 8px"
          data-testid="accounts-mixed-currency-sort-hint"
        >
          {{ t("accounts.list.mixedCurrencySortHint") }}
        </NText>
      </div>
      <NDataTable
        :columns="columns"
        :data="filteredBalances"
        :loading="balancesRunner.loading.value || archiveChanging"
        :bordered="false"
        size="small"
        :row-props="rowProps"
      >
        <template #empty>
          <span
            v-if="
              !balancesRunner.loading.value && !balancesRunner.error.value && balances.length === 0
            "
            data-testid="accounts-empty-guide"
          >
            {{ isMobileTier ? t("accounts.list.emptyGuideMobile") : t("accounts.list.emptyGuide") }}
          </span>
          <span
            v-else-if="
              !balancesRunner.loading.value &&
              !balancesRunner.error.value &&
              balances.length > 0 &&
              normalBalances.length === 0
            "
            data-testid="accounts-all-archived-guide"
          >
            {{ t("accounts.list.allArchivedGuide") }}
          </span>
          <span
            v-else-if="
              !balancesRunner.loading.value &&
              !balancesRunner.error.value &&
              normalBalances.length > 0 &&
              filteredBalances.length === 0
            "
            data-testid="accounts-no-match-guide"
          >
            {{ t("accounts.list.noMatchGuide") }}
          </span>
        </template>
      </NDataTable>
    </NCard>

    <!-- 已归档分区（spec #1952 / ADR-0142 决策 1）：页底、默认折叠、标题行带数量与
         余额合计（与主表同一份余额快照派生，不重算、不加不减）；展开后才渲染表格
         （折叠即不挂载行，不靠样式隐藏）。空集不渲染空卡（v-if）。 -->
    <NCard v-if="archivedBalances.length > 0" size="small" data-testid="accounts-archived-card">
      <template #header>
        <NButton
          quaternary
          size="small"
          data-testid="accounts-archived-toggle"
          :aria-expanded="archivedExpanded"
          :aria-label="
            archivedExpanded ? t('accounts.archived.collapse') : t('accounts.archived.expand')
          "
          :class="isMobileTier ? 'touch-hit-area' : undefined"
          :style="
            isMobileTier
              ? {
                  maxWidth: '100%',
                  height: 'auto',
                  textAlign: 'left',
                  whiteSpace: 'normal',
                  '--touch-hit-inset': '-10px -14px',
                }
              : {
                  maxWidth: '100%',
                  height: 'auto',
                  textAlign: 'left',
                  whiteSpace: 'normal',
                }
          "
          @click="archivedExpanded = !archivedExpanded"
        >
          <NIcon :style="archivedChevronStyle"><ChevronDown /></NIcon>
          <span style="margin-left: 4px; white-space: normal">{{
            t("accounts.archived.title")
          }}</span>
          <span
            data-testid="accounts-archived-summary"
            :style="{
              marginLeft: '8px',
              fontWeight: 'normal',
              color: archivedSummaryColor,
              whiteSpace: 'normal',
            }"
          >
            {{ archivedSummary }}
          </span>
        </NButton>
      </template>
      <NDataTable
        v-if="archivedExpanded"
        :columns="columns"
        :data="archivedBalances"
        :loading="balancesRunner.loading.value || archiveChanging"
        :bordered="false"
        size="small"
        :row-props="rowProps"
      />
    </NCard>

    <AppModal
      :show="profileIntent !== null"
      :title="t('accounts.creditProfile.title')"
      preset="card"
      display-directive="if"
      card-size="sm"
      data-testid="account-credit-profile-modal"
      @update:show="
        (show: boolean) => {
          if (!show) closeProfile();
        }
      "
    >
      <NForm
        v-if="profileIntent && profileCredit"
        label-placement="left"
        :label-width="isMobileTier ? undefined : 'auto'"
        :show-feedback="false"
        size="small"
      >
        <NSpace vertical :size="12">
          <NFormItem :label="t('accounts.creditProfile.account')">
            <NText>{{ profileIntent.row.account.name }}</NText>
          </NFormItem>
          <NFormItem :label="t('accounts.credit.limit')">
            <NText>{{
              profileCredit.limitCents === null
                ? t("accounts.credit.usageUnset")
                : formatAmount(profileCredit.limitCents, profileCurrency)
            }}</NText>
          </NFormItem>
          <NFormItem :label="t('accounts.credit.usageLabel')">
            <NText>{{ profileUsageText }}</NText>
          </NFormItem>
          <NFormItem :label="t('accounts.credit.statementDay')">
            <NText>{{
              profileIntent.row.account.statement_day ?? t("accounts.creditProfile.dayUnset")
            }}</NText>
          </NFormItem>
          <NFormItem :label="t('accounts.credit.dueDay')">
            <NText>{{
              profileIntent.row.account.due_day ?? t("accounts.creditProfile.dayUnset")
            }}</NText>
          </NFormItem>
          <NFormItem :label="t('accounts.credit.nextLabel')">
            <NText>{{ profileNextNodesText }}</NText>
          </NFormItem>
          <NSpace justify="end" :size="8">
            <NButton @click="closeProfile">{{ t("accounts.edit.cancel") }}</NButton>
          </NSpace>
        </NSpace>
      </NForm>
    </AppModal>

    <!-- 编辑账户弹窗：type 不可改（参与余额符号归属），币种仅无交易账户可改（后端校验）。
         显示由「意图非空」派生（无独立 show 布尔），关闭（✕ / ESC / 取消 / 提交成功）
         统一经工厂清回 null 终态；序号作表单 key 强制重建（ADR-0072）。 -->
    <AppModal
      :show="editIntent !== null"
      :title="t('accounts.edit.title')"
      preset="card"
      display-directive="if"
      card-size="sm"
      @update:show="
        (show: boolean) => {
          if (!show) closeEdit();
        }
      "
    >
      <NForm
        v-if="editIntent"
        :key="editSeq"
        label-placement="left"
        :label-width="isMobileTier ? undefined : 'auto'"
        :show-feedback="false"
        size="small"
        @submit.prevent="submitEdit"
      >
        <!-- 行距节奏容器：NFormItem 默认零行距，表单项与按钮行同包（ADR-0079 决策 4 / issue #804） -->
        <NSpace vertical :size="12">
          <NFormItem :label="t('accounts.create.name')">
            <NInput
              v-model:value="editName"
              :placeholder="t('accounts.create.namePlaceholder')"
              data-testid="account-edit-name"
            />
          </NFormItem>
          <NFormItem :label="t('accounts.create.type')">
            <div style="width: 100%">
              <NInput :value="accountTypeLabel(editIntent.row)" disabled />
              <NText
                depth="3"
                style="display: block; margin-top: 4px; font-size: 12px"
                data-testid="account-edit-type-hint"
              >
                {{ t("accounts.edit.typeLockedHint") }}
              </NText>
            </div>
          </NFormItem>
          <NFormItem :label="t('accounts.create.currency')">
            <div style="width: 100%">
              <AppSelect
                v-model:value="editCurrency"
                :options="currencyOptions()"
                :disabled="editCurrencyLocked"
                style="width: 100%"
              />
              <NText
                depth="3"
                style="display: block; margin-top: 4px; font-size: 12px"
                data-testid="account-edit-currency-hint"
              >
                {{
                  t(
                    editCurrencyLocked
                      ? "accounts.edit.currencyLockedHint"
                      : "accounts.edit.currencyRuleHint",
                  )
                }}
              </NText>
            </div>
          </NFormItem>
          <!-- 信用卡档案字段与只读摘要（spec #1327 / ADR-0119）：仅信用卡账户出现。
               摘要是**已保存**的额度用量与下次账单节点，不随上方未提交的输入实时变化。 -->
          <NFormItem v-if="isCreditEdit" :label="t('accounts.credit.limit')">
            <NInputNumber
              v-model:value="editCreditLimit"
              :precision="2"
              :min="0"
              :placeholder="t('accounts.credit.limitPlaceholder')"
              style="width: 100%"
            />
          </NFormItem>
          <NFormItem v-if="isCreditEdit" :label="t('accounts.credit.statementDay')">
            <NInputNumber
              v-model:value="editStatementDay"
              :precision="0"
              :min="1"
              :max="31"
              :placeholder="t('accounts.credit.dayPlaceholder')"
              style="width: 100%"
            />
          </NFormItem>
          <NFormItem v-if="isCreditEdit" :label="t('accounts.credit.dueDay')">
            <NInputNumber
              v-model:value="editDueDay"
              :precision="0"
              :min="1"
              :max="31"
              :placeholder="t('accounts.credit.dayPlaceholder')"
              style="width: 100%"
            />
          </NFormItem>
          <NFormItem v-if="isCreditEdit" :label="t('accounts.credit.usageLabel')">
            <NText>{{ editUsageText }}</NText>
          </NFormItem>
          <NFormItem v-if="isCreditEdit" :label="t('accounts.credit.nextLabel')">
            <NText>{{ editNextNodesText }}</NText>
          </NFormItem>
          <NSpace justify="end" :size="8">
            <NButton :disabled="savingEdit" @click="closeEdit">{{
              t("accounts.edit.cancel")
            }}</NButton>
            <NButton
              type="primary"
              attr-type="submit"
              :loading="savingEdit"
              :disabled="savingEdit"
              @click="submitEdit"
            >
              {{ t("accounts.edit.save") }}
            </NButton>
          </NSpace>
        </NSpace>
      </NForm>
    </AppModal>

    <!-- 调整余额弹窗：输入目标余额，实时显示差额与去向；日期默认今天可改（对账常补记）。
         显示由「意图非空」派生（无独立 show 布尔），关闭（✕ / ESC / 取消 / 提交成功）
         统一经工厂清回 null 终态；序号作表单 key 强制重建（ADR-0072）。 -->
    <AppModal
      :show="adjustIntent !== null"
      :title="t('accounts.adjust.title')"
      preset="card"
      display-directive="if"
      card-size="sm"
      @update:show="
        (show: boolean) => {
          if (!show) closeAdjust();
        }
      "
    >
      <NForm
        v-if="adjustIntent"
        :key="adjustSeq"
        label-placement="left"
        :label-width="isMobileTier ? undefined : 'auto'"
        :show-feedback="false"
        size="small"
        @submit.prevent="submitAdjust"
      >
        <!-- 行距节奏容器：NFormItem 默认零行距，表单项与按钮行同包（ADR-0079 决策 4 / issue #804） -->
        <NSpace vertical :size="12">
          <NFormItem :label="t('accounts.adjust.currentBalance')">
            <NText>{{ formatAmount(adjustIntent.row.balance_cents, adjustCurrency) }}</NText>
          </NFormItem>
          <NFormItem :label="t('accounts.adjust.targetBalance')">
            <NInputNumber
              v-model:value="adjustTarget"
              :placeholder="t('accounts.adjust.targetPlaceholder')"
              style="width: 100%"
            />
          </NFormItem>
          <NFormItem :label="t('accounts.adjust.date')">
            <AppDatePicker v-model:value="adjustDate" type="date" style="width: 100%" />
          </NFormItem>
          <NFormItem :label="t('accounts.adjust.delta')">
            <NText v-if="adjustDelta === null">—</NText>
            <NText v-else-if="adjustDelta === 0">{{ t("accounts.adjust.deltaZero") }}</NText>
            <NText v-else-if="adjustDeltaText" :type="adjustDelta! > 0 ? 'success' : 'warning'">
              {{ adjustDeltaText }}{{ t("accounts.adjust.hint") }}
            </NText>
          </NFormItem>
          <NSpace justify="end" :size="8">
            <NButton :disabled="adjusting" @click="closeAdjust">{{
              t("accounts.edit.cancel")
            }}</NButton>
            <NButton
              type="primary"
              attr-type="submit"
              :loading="adjusting"
              :disabled="adjustTargetCents === null || adjustDelta === 0 || adjusting"
              @click="submitAdjust"
            >
              {{ t("accounts.adjust.confirm") }}
            </NButton>
          </NSpace>
        </NSpace>
      </NForm>
    </AppModal>

    <AppModal
      :show="txnCreateIntent?.type === 'create'"
      :title="txnCreateTitle"
      preset="card"
      display-directive="if"
      card-size="md"
      @update:show="
        (show: boolean) => {
          if (!show) closeTxnCreate();
        }
      "
    >
      <TransactionForm
        v-if="txnCreateIntent?.type === 'create'"
        :key="txnCreateSeq"
        :kind="txnCreateIntent.kind"
        :preset="txnCreateIntent.preset ?? null"
        @created="onTxnCreated"
        @kind-change="onTxnCreateKindChange"
      />
    </AppModal>

    <!-- 行菜单（操作列「⋯」与行右键共用）：手动定位弹出；开合上报经薄封装
         attrs watch 自动生效（`:show` 绑定照旧） -->
    <AppDropdown
      trigger="manual"
      placement="bottom-start"
      :show="menuShow"
      :x="menuX"
      :y="menuY"
      :options="menuOptions"
      style="max-width: 140px"
      @select="rowMenu.select"
      @clickoutside="rowMenu.close"
    />
  </NSpace>
</template>
