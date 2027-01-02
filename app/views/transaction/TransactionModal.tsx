import {
  cleanup,
  effect,
  keymap,
  platform,
  Scroll,
  signal,
  Text,
  View,
  windowSize,
  type InputRef,
} from "nsh";
import { Button, Input, Tab, Tabs } from "nsh/base";
import { isAvailable as isDesktopAvailable } from "nsh/desktop";
import { LedgerPolicy, LedgerTransactions } from "../../api";
import {
  AppDialog,
  Field,
  MoneyInput,
  PinyinCombobox,
  SingleSelect,
  UnifiedPeriodPicker,
} from "../../components";
import { t } from "nsh/i18n";
import { formatAmount } from "../../money";
import type {
  Policy,
  Transaction,
  TransactionFundingInput,
  TransactionInput,
  TransactionKind,
} from "../../types";
import { todayIsoDate } from "../../state/coreDomain";
import { registerDirtyChecker, reportAppError } from "../../state/desktop";
import { openOverlayNames } from "../../overlayRegistry";
import {
  isPhoneTier,
  modalCardClass,
  modalCardStyle,
  showShortcutHints,
  touchControlHeight,
} from "../../state/responsive";
import { tabShortcutHint } from "../../state/shortcuts";
import {
  accountById,
  baseCurrency,
  categories,
  currencyByCode,
  fundingCandidateAccounts,
  merchants,
  refreshReferenceKinds,
  registerFormConsumer,
  selectableAccounts,
} from "../../state/referenceStore";
import { toastSuccess, toastWarning } from "../../state/toast";

export type EditableKind = "expense" | "income" | "transfer";
type TransactionFormMode = EditableKind | "premium" | "claim";
type FormModeGroupId = "daily" | "special";

interface FormModeItem {
  mode: TransactionFormMode;
  dotClass: string;
}

interface FormModeGroup {
  id: FormModeGroupId;
  labelKey: "transactions.form.groupDaily" | "transactions.form.groupSpecial";
  items: FormModeItem[];
}

const FORM_MODE_GROUPS: FormModeGroup[] = [
  {
    id: "daily",
    labelKey: "transactions.form.groupDaily",
    items: [
      { mode: "expense", dotClass: "bg-destructive" },
      { mode: "income", dotClass: "bg-success" },
      { mode: "transfer", dotClass: "bg-info" },
    ],
  },
  {
    id: "special",
    labelKey: "transactions.form.groupSpecial",
    items: [
      { mode: "premium", dotClass: "bg-warning" },
      { mode: "claim", dotClass: "bg-success" },
    ],
  },
];

const FORM_MODE_ITEMS: FormModeItem[] = FORM_MODE_GROUPS.flatMap((g) => g.items);

function shortcutIndexForMode(mode: TransactionFormMode): number {
  return FORM_MODE_ITEMS.findIndex((item) => item.mode === mode);
}

function modeLabel(mode: TransactionFormMode): string {
  if (mode === "premium") return t("transactions.form.premium");
  if (mode === "claim") return t("transactions.form.claim");
  return t(`transactions.kind.${mode}`);
}

function kindForMode(mode: TransactionFormMode): TransactionKind {
  if (mode === "premium") return "expense";
  if (mode === "claim") return "income";
  return mode;
}

export interface FundingDraftRow {
  uid: number;
  accountId: string;
  amountCents: number | null;
  label: string;
}

export interface TransactionModalProps {
  open: () => boolean;
  editing: () => Transaction | null;
  initialKind?: () => EditableKind;
  presetAccountId?: () => string | null;
  presetToAccountId?: () => string | null;
  duplicateFrom?: () => Transaction | null;
  today?: string;
  onClose: () => void;
  onSaved: (mode: "create" | "edit", txId: string) => void;
}

let nextFundingUid = 1;

function makeFundingRow(
  accountId = "",
  amountCents: number | null = null,
  label = "",
): FundingDraftRow {
  return {
    uid: nextFundingUid++,
    accountId,
    amountCents,
    label,
  };
}

export function TransactionModal(props: TransactionModalProps) {
  const defaultDate = props.today ?? todayIsoDate();

  const formMode = signal<TransactionFormMode>("expense");
  const kind = (): TransactionKind => kindForMode(formMode());
  const isPolicyMode = () => {
    const m = formMode();
    return m === "premium" || m === "claim";
  };
  const amountCents = signal<number | null>(null);
  const amountError = signal<string | null>(null);
  const currencyCode = signal("CNY");
  const accountId = signal<string>("");
  const toAccountId = signal<string>("");
  const categoryId = signal<string | null>(null);
  const merchantId = signal<string | null>(null);
  const policyId = signal<string | null>(null);
  const policyList = signal<Policy[]>([]);
  const date = signal<string | null>(defaultDate);
  const note = signal("");
  const fundingEnabled = signal(false);
  const fundingRows = signal<FundingDraftRow[]>([]);
  const submitting = signal(false);
  const errorText = signal<string | null>(null);
  const dirty = signal(false);

  let mounted = true;
  let lastHydrationKey: string | null = null;
  let unregisterConsumer: (() => void) | null = null;
  let amountInputRef: InputRef | null = null;

  const unregisterDirty = registerDirtyChecker(() => props.open() && dirty());
  cleanup(() => {
    mounted = false;
    unregisterDirty();
    unregisterConsumer?.();
    unregisterConsumer = null;
  });

  const activeCurrency = () => currencyByCode(currencyCode());
  const currencySymbol = () => activeCurrency()?.symbol ?? "¥";

  const isEditing = () => props.editing() !== null;
  const hasExistingFundings = () => (props.editing()?.fundings.length ?? 0) > 0;
  const showFundingSection = () =>
    (formMode() === "expense" && isDesktopAvailable) ||
    (kind() === "expense" && hasExistingFundings());

  const selectFormMode = (next: TransactionFormMode) => {
    const prev = formMode();
    if (prev === next) return;
    const prevKind = kindForMode(prev);
    const nextKind = kindForMode(next);
    formMode.set(next);
    if (next !== "expense") fundingEnabled.set(false);
    if (next === "premium" || next === "claim") {
      merchantId.set(null);
    } else {
      policyId.set(null);
    }
    if ((prevKind === "income") !== (nextKind === "income") || nextKind === "transfer") {
      categoryId.set(null);
    }
    dirty.set(true);
  };

  const submitShortcutHint = () => {
    try {
      return keymap.label("mod+enter");
    } catch {
      return "Ctrl+Enter";
    }
  };

  effect(() => {
    if (!platform.desktop || !props.open()) return;
    const unbinds: (() => void)[] = [
      keymap.bind(
        "mod+enter",
        () => {
          const stack = openOverlayNames();
          if (stack[stack.length - 1] !== "dialog:tx-form") return;
          if (submitting()) return;
          void handleSubmit();
        },
        { overFocused: true, when: "always" },
      ),
    ];
    if (!isEditing()) {
      FORM_MODE_ITEMS.forEach((item, idx) => {
        unbinds.push(
          keymap.bind(
            `alt+${idx + 1}`,
            () => {
              const stack = openOverlayNames();
              if (stack[stack.length - 1] !== "dialog:tx-form") return;
              selectFormMode(item.mode);
            },
            { overFocused: true, when: "always" },
          ),
        );
      });
    }
    return () => {
      for (const unbind of unbinds) unbind();
    };
  });

  const accountOptions = () =>
    selectableAccounts().map((a) => ({
      value: a.id,
      title: `${a.name} (${a.currency_code})`,
    }));

  const fundingAccountOptions = () =>
    fundingCandidateAccounts().map((a) => ({
      value: a.id,
      title: `${a.name} (${a.currency_code})`,
    }));

  const categoryOptions = () => {
    const k = kind();
    const targetKind = k === "income" ? "income" : "expense";
    const list = categories().filter((c) => !c.is_deleted && c.kind === targetKind);
    const parentName = new Map(list.filter((c) => c.parent_id === null).map((c) => [c.id, c.name]));
    return list
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "zh"))
      .map((c) => {
        const p = c.parent_id ? parentName.get(c.parent_id) : undefined;
        return {
          value: c.id,
          title: p ? `${p} > ${c.name}` : c.name,
        };
      });
  };

  const merchantOptions = () =>
    [...merchants()]
      .sort((a, b) => a.name.localeCompare(b.name, "zh"))
      .map((m) => ({
        value: m.id,
        title: m.name,
      }));

  const policyOptions = () => {
    const items = [...policyList()]
      .filter((p) => !p.is_deleted)
      .sort((a, b) => a.product_name.localeCompare(b.product_name, "zh"))
      .map((p) => ({
        value: p.id,
        title: p.policy_number ? `${p.product_name} (${p.policy_number})` : p.product_name,
      }));
    const currentId = props.editing()?.policy_id ?? policyId();
    if (currentId && !items.some((item) => item.value === currentId)) {
      const label =
        props.editing()?.policy_id === currentId
          ? (props.editing()?.source?.display_name ?? currentId)
          : currentId;
      items.unshift({ value: currentId, title: label });
    }
    return items;
  };

  const fundingSumCents = () => fundingRows().reduce((sum, row) => sum + (row.amountCents ?? 0), 0);

  const fundingDeltaCents = () => {
    if (!fundingEnabled()) return 0;
    const total = amountCents() ?? 0;
    return total - fundingSumCents();
  };

  const hydrate = (input: {
    editTx: Transaction | null;
    dupTx: Transaction | null;
    initKind: EditableKind;
    presetAcc: string | null;
    presetTo: string | null;
  }) => {
    const { editTx, dupTx, initKind, presetAcc, presetTo } = input;
    const key = editTx
      ? `edit:${editTx.id}:${editTx.amount_cents}:${editTx.date}:${editTx.note ?? ""}:${editTx.policy_id ?? ""}`
      : dupTx
        ? `dup:${dupTx.id}`
        : `create:${initKind}:${presetAcc ?? ""}:${presetTo ?? ""}`;
    if (key === lastHydrationKey) return;
    lastHydrationKey = key;

    errorText.set(null);
    amountError.set(null);
    dirty.set(false);

    if (editTx) {
      const isPolicyTx =
        Boolean(editTx.policy_id) && (editTx.kind === "expense" || editTx.kind === "income");
      const nextMode: TransactionFormMode = isPolicyTx
        ? editTx.kind === "income"
          ? "claim"
          : "premium"
        : editTx.kind === "income" || editTx.kind === "transfer"
          ? editTx.kind
          : "expense";
      formMode.set(nextMode);
      amountCents.set(editTx.amount_cents);
      currencyCode.set(editTx.currency_code);
      accountId.set(editTx.account_id ?? "");
      toAccountId.set(editTx.to_account_id ?? "");
      categoryId.set(editTx.category_id);
      merchantId.set(isPolicyTx ? null : editTx.merchant_id);
      policyId.set(editTx.policy_id);
      date.set(editTx.date);
      note.set(editTx.note ?? "");
      if (editTx.fundings.length > 0) {
        fundingEnabled.set(true);
        fundingRows.set(
          editTx.fundings.map((f) => makeFundingRow(f.account_id, f.amount_cents, f.label ?? "")),
        );
      } else {
        fundingEnabled.set(false);
        fundingRows.set([]);
      }
      return;
    }

    if (dupTx) {
      const isDupPolicy =
        Boolean(dupTx.policy_id) && (dupTx.kind === "expense" || dupTx.kind === "income");
      const nextMode: TransactionFormMode = isDupPolicy
        ? dupTx.kind === "income"
          ? "claim"
          : "premium"
        : dupTx.kind === "income" || dupTx.kind === "transfer"
          ? dupTx.kind
          : "expense";
      formMode.set(nextMode);
      amountCents.set(dupTx.amount_cents);
      currencyCode.set(dupTx.currency_code);
      accountId.set(dupTx.account_id ?? "");
      toAccountId.set(dupTx.to_account_id ?? "");
      categoryId.set(dupTx.category_id);
      merchantId.set(isDupPolicy ? null : dupTx.merchant_id);
      policyId.set(isDupPolicy ? dupTx.policy_id : null);
      date.set(defaultDate);
      note.set(dupTx.note ?? "");
      fundingEnabled.set(false);
      fundingRows.set([]);
      return;
    }

    const firstAccount = presetAcc ?? selectableAccounts()[0]?.id ?? "";
    const firstAccObj = firstAccount ? accountById(firstAccount) : undefined;
    formMode.set(initKind);
    amountCents.set(null);
    currencyCode.set(firstAccObj?.currency_code ?? baseCurrency());
    accountId.set(firstAccount);
    toAccountId.set(presetTo ?? "");
    categoryId.set(null);
    merchantId.set(null);
    policyId.set(null);
    date.set(defaultDate);
    note.set("");
    fundingEnabled.set(false);
    fundingRows.set([]);
  };

  effect(() => {
    if (props.open()) {
      const editTx = props.editing();
      const dupTx = props.duplicateFrom?.() ?? null;
      const initKind = props.initialKind?.() ?? "expense";
      const presetAcc = props.presetAccountId?.() ?? null;
      const presetTo = props.presetToAccountId?.() ?? null;
      queueMicrotask(() => {
        if (!mounted || !props.open()) return;
        hydrate({ editTx, dupTx, initKind, presetAcc, presetTo });
        void (LedgerPolicy.listPolicies() as Promise<Policy[]>)
          .then((list) => {
            if (mounted && props.open() && Array.isArray(list)) {
              policyList.set(list);
            }
          })
          .catch(() => {
            if (mounted && props.open()) policyList.set([]);
          });
        if (!unregisterConsumer) {
          unregisterConsumer = registerFormConsumer();
        }
        queueMicrotask(() => {
          if (mounted && props.open()) amountInputRef?.focus();
        });
      });
    } else {
      lastHydrationKey = null;
      unregisterConsumer?.();
      unregisterConsumer = null;
      queueMicrotask(() => {
        if (mounted && !props.open() && dirty()) {
          dirty.set(false);
        }
      });
    }
  });

  const toggleFunding = () => {
    if (!isDesktopAvailable && !hasExistingFundings()) return;
    const next = !fundingEnabled();
    fundingEnabled.set(next);
    dirty.set(true);
    if (next && fundingRows().length === 0) {
      const candidates = fundingCandidateAccounts();
      const firstId = accountId() || candidates[0]?.id || "";
      const secondId = candidates.find((a) => a.id !== firstId)?.id ?? "";
      const total = amountCents();
      fundingRows.set([makeFundingRow(firstId, total, ""), makeFundingRow(secondId, null, "")]);
    }
  };

  const updateFundingRow = (uid: number, patch: Partial<Omit<FundingDraftRow, "uid">>) => {
    const nextRows = fundingRows().map((r) => (r.uid === uid ? { ...r, ...patch } : r));
    fundingRows.set(nextRows);
    if (!isEditing() && patch.accountId && nextRows[0]?.uid === uid) {
      const acc = accountById(patch.accountId);
      if (acc) currencyCode.set(acc.currency_code);
    }
    dirty.set(true);
  };

  const removeFundingRow = (uid: number) => {
    fundingRows.set(fundingRows().filter((r) => r.uid !== uid));
    dirty.set(true);
  };

  const addFundingRow = () => {
    const rem = fundingDeltaCents();
    const used = new Set(fundingRows().map((r) => r.accountId));
    const fallback =
      fundingCandidateAccounts().find((a) => !used.has(a.id))?.id ??
      fundingCandidateAccounts()[0]?.id ??
      "";
    fundingRows.set([...fundingRows(), makeFundingRow(fallback, rem > 0 ? rem : null, "")]);
    dirty.set(true);
  };

  const validateAndBuildInput = (): TransactionInput | null => {
    const k = kind();
    const amt = amountCents();
    if (amountError()) {
      errorText.set(amountError());
      return null;
    }
    if (amt === null || amt <= 0) {
      errorText.set("请输入大于 0 的金额");
      return null;
    }
    const txDate = date();
    if (!txDate) {
      errorText.set("请选择交易日期");
      return null;
    }
    const cur = currencyCode();
    if (!cur) {
      errorText.set("请选择币种");
      return null;
    }

    const useFunding = k === "expense" && fundingEnabled();
    let fundingPayload: TransactionFundingInput[] | null = null;
    let resolvedAccountId: string | null = accountId() || null;

    if (useFunding) {
      const list = fundingRows();
      if (list.length < 2) {
        errorText.set("多账户拆账至少需要 2 条资金来源");
        return null;
      }
      const built: TransactionFundingInput[] = [];
      let sum = 0;
      for (const row of list) {
        if (!row.accountId) {
          errorText.set("请为每条资金拆账选择账户");
          return null;
        }
        if (row.amountCents === null || row.amountCents <= 0) {
          errorText.set("每条资金拆账金额必须大于 0");
          return null;
        }
        sum += row.amountCents;
        built.push({
          account_id: row.accountId,
          amount_cents: row.amountCents,
          label: row.label.trim() || null,
        });
      }
      if (sum !== amt) {
        errorText.set(
          `资金拆账合计（${formatAmount(sum, activeCurrency())}）与交易总额（${formatAmount(amt, activeCurrency())}）不一致`,
        );
        return null;
      }
      fundingPayload = built;
      resolvedAccountId = built[0]?.account_id ?? null;
    } else if (!resolvedAccountId) {
      errorText.set(k === "transfer" ? "请选择转出账户" : "请选择账户");
      return null;
    }

    if (k === "transfer") {
      if (!toAccountId()) {
        errorText.set("请选择转入账户");
        return null;
      }
      if (toAccountId() === resolvedAccountId) {
        errorText.set("转出账户与转入账户不能相同");
        return null;
      }
    }

    if (isPolicyMode() && !policyId()) {
      errorText.set(
        policyOptions().length === 0
          ? t("transactions.form.policyEmptyHint")
          : t("transactions.form.policyRequired"),
      );
      return null;
    }

    return {
      kind: k,
      amount_cents: amt,
      currency_code: cur,
      account_id: resolvedAccountId,
      to_account_id: k === "transfer" ? toAccountId() : null,
      funding_account_id: null,
      funding: fundingPayload,
      category_id: k === "transfer" ? null : categoryId(),
      merchant_id: k === "transfer" || isPolicyMode() ? null : merchantId(),
      policy_id: isPolicyMode() ? policyId() : null,
      loan_id: props.editing()?.loan_id ?? null,
      refund_of_transaction_id: props.editing()?.refund_of_transaction_id ?? null,
      source_order_no: props.editing()?.source_order_no ?? null,
      note: note().trim() || null,
      date: txDate,
    };
  };

  const handleSubmit = async () => {
    if (submitting()) return;
    errorText.set(null);
    const input = validateAndBuildInput();
    if (!input) return;

    const editTx = props.editing();
    submitting.set(true);
    try {
      if (editTx) {
        await LedgerTransactions.updateTransaction(editTx.id, input);
        dirty.set(false);
        void refreshReferenceKinds(["accounts"]);
        toastSuccess("已保存交易");
        props.onSaved("edit", editTx.id);
      } else {
        const createdId = await LedgerTransactions.createTransaction(input);
        dirty.set(false);
        void refreshReferenceKinds(["accounts"]);
        toastSuccess("已创建交易");
        props.onSaved("create", createdId);
      }
    } catch (err) {
      const msg = reportAppError(err);
      errorText.set(msg);
      toastWarning(msg);
    } finally {
      submitting.set(false);
    }
  };

  const titleText = () =>
    isEditing()
      ? t("transactions.edit.title")
      : t("transactions.create.titleWithKind", { kind: modeLabel(formMode()) });

  const showDesktopSidebar = () => !isEditing() && !isPhoneTier();
  const dialogDesktopWidth = () => (isEditing() ? 560 : 680);
  const desktopBodyHeight = () => Math.max(240, Math.min(420, windowSize().height - 220));

  const renderFormFields = () => (
    <View class="gap-3">
      <If when={!isEditing() && isPhoneTier()}>
        <Scroll horizontal scrollbar={false} class="w-full min-w-0 border-b border-border">
          <Tabs
            testID="tx-form-kind-strip"
            orientation="horizontal"
            accessibilityLabel={t("transactions.create.title")}
            class="flex-row items-center gap-1"
            indicatorClass="bottom-0 h-[2px] rounded-full bg-primary"
          >
            {FORM_MODE_ITEMS.map((item) => {
              const selected = () => formMode() === item.mode;
              return (
                <Tab
                  testID={`tx-form-kind-${item.mode}`}
                  accessibilityLabel={modeLabel(item.mode)}
                  selected={selected()}
                  class={`min-h-9 py-1.5 px-3 rounded-t-[6px] flex-row items-center justify-center gap-1.5 shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-ring/70 ${
                    selected() ? "" : "hover:bg-accent/40"
                  }`}
                  onPress={() => {
                    selectFormMode(item.mode);
                  }}
                >
                  <View class={`w-1.5 h-1.5 rounded-full shrink-0 ${item.dotClass}`} />
                  <Text
                    class={`text-[13px] whitespace-nowrap ${
                      selected() ? "font-semibold text-primary" : "text-muted-foreground"
                    }`}
                  >
                    {modeLabel(item.mode)}
                  </Text>
                </Tab>
              );
            })}
          </Tabs>
        </Scroll>
      </If>

      <View class={isPhoneTier() ? "flex-col gap-3" : "flex-row gap-3"}>
        <View class="flex-1">
          <Field label={t("transactions.field.amount")} required error={() => amountError()}>
            <View class="flex-row items-center gap-2">
              <View class="flex-1 min-w-0">
                <MoneyInput
                  inputTestID="tx-form-amount"
                  inputRef={(ref) => {
                    amountInputRef = ref;
                  }}
                  cents={amountCents}
                  symbol={currencySymbol()}
                  minCents={1}
                  required
                  onCentsChange={(c) => {
                    amountCents.set(c);
                    dirty.set(true);
                  }}
                  onErrorChange={(err) => {
                    amountError.set(err);
                  }}
                />
              </View>
              <View class="min-h-8 py-1 px-2 rounded-[6px] border border-border/70 bg-muted/40 items-center justify-center shrink-0">
                <Text class="text-[11px] font-medium text-muted-foreground">{currencyCode()}</Text>
              </View>
            </View>
          </Field>
        </View>
        <View class={isPhoneTier() ? "w-full" : "w-[180px]"}>
          <Field label={t("transactions.form.date")} required>
            <UnifiedPeriodPicker
              mode="date"
              name="tx-form-date"
              inputTestID="tx-form-date"
              focusable={false}
              value={date}
              today={defaultDate}
              cleanable={false}
              onChange={(v) => {
                date.set(v);
                dirty.set(true);
              }}
            />
          </Field>
        </View>
      </View>

      <If when={kind() !== "expense" || !fundingEnabled()}>
        <View class={isPhoneTier() ? "flex-col gap-3" : "flex-row gap-3"}>
          <View class="flex-1">
            <Field
              label={
                kind() === "transfer"
                  ? t("transactions.field.fromAccount")
                  : t("transactions.form.account")
              }
              required
            >
              <SingleSelect
                name="tx-form-account"
                triggerTestID="tx-form-account"
                items={accountOptions()}
                value={accountId}
                onChange={(v) => {
                  accountId.set(v);
                  const acc = accountById(v);
                  if (acc && !isEditing()) currencyCode.set(acc.currency_code);
                  dirty.set(true);
                }}
              />
            </Field>
          </View>

          <If when={kind() === "transfer"}>
            <View class="flex-1">
              <Field label={t("transactions.field.toAccount")} required>
                <SingleSelect
                  name="tx-form-to-account"
                  triggerTestID="tx-form-to-account"
                  items={accountOptions()}
                  value={toAccountId}
                  onChange={(v) => {
                    toAccountId.set(v);
                    dirty.set(true);
                  }}
                />
              </Field>
            </View>
          </If>
        </View>
      </If>

      <If when={kind() !== "transfer"}>
        <View class={isPhoneTier() ? "flex-col gap-3" : "flex-row gap-3"}>
          <View class="flex-1">
            <Field label={t("transactions.columns.category")}>
              <PinyinCombobox
                name="tx-form-category"
                inputTestID="tx-form-category"
                items={categoryOptions()}
                value={categoryId}
                placeholder="输入分类名或拼音首字母"
                onChange={(v) => {
                  categoryId.set(v);
                  dirty.set(true);
                }}
              />
            </Field>
          </View>
          <If
            when={isPolicyMode()}
            else={
              <View class="flex-1">
                <Field label={t("transactions.columns.merchant")}>
                  <PinyinCombobox
                    name="tx-form-merchant"
                    inputTestID="tx-form-merchant"
                    items={merchantOptions()}
                    value={merchantId}
                    placeholder="输入商户名或拼音首字母"
                    onChange={(v) => {
                      merchantId.set(v);
                      dirty.set(true);
                    }}
                  />
                </Field>
              </View>
            }
          >
            <View class="flex-1">
              <Field
                label={t("transactions.form.policy")}
                required
                helper={() =>
                  policyOptions().length === 0 ? t("transactions.form.policyEmptyHint") : null
                }
              >
                <PinyinCombobox
                  name="tx-form-policy"
                  inputTestID="tx-form-policy"
                  items={policyOptions()}
                  value={policyId}
                  placeholder={t("transactions.form.policyPlaceholder")}
                  onChange={(v) => {
                    policyId.set(v);
                    dirty.set(true);
                  }}
                />
              </Field>
            </View>
          </If>
        </View>
      </If>

      <If when={showFundingSection()}>
        <View class="rounded-[10px] border border-border bg-background/60 p-3 gap-2.5">
          <View class="flex-row items-center justify-between gap-2">
            <View class="gap-0.5">
              <Text class="text-[12px] font-semibold text-foreground">
                多账户资金拆账（Funding）
              </Text>
              <Text class="text-[11px] text-muted-foreground">
                单笔支出由多个账户共同出资时开启
              </Text>
            </View>
            <Button
              testID="tx-form-funding-toggle"
              focusable={false}
              class={`h-7 px-2.5 rounded-[6px] border items-center justify-center ${
                fundingEnabled()
                  ? "border-primary/50 bg-primary/15"
                  : "border-border bg-card hover:bg-accent"
              }`}
              onPress={toggleFunding}
            >
              <Text
                class={`text-[11px] font-medium whitespace-nowrap ${
                  fundingEnabled() ? "text-primary" : "text-foreground"
                }`}
              >
                {fundingEnabled() ? "已开启拆账" : "开启拆账"}
              </Text>
            </Button>
          </View>

          <If when={fundingEnabled()}>
            <View class="gap-2 pt-1 border-t border-border/60">
              <Each of={fundingRows()} key={(r) => String(r.uid)}>
                {(row, idx) => (
                  <View
                    testID={`tx-funding-row-${idx()}`}
                    class={isPhoneTier() ? "flex-col gap-2" : "flex-row items-center gap-2"}
                  >
                    <View class={isPhoneTier() ? "w-full" : "flex-1 min-w-[140px]"}>
                      <SingleSelect
                        name={`tx-funding-account-${row().uid}`}
                        triggerTestID={`tx-funding-account-${idx()}`}
                        items={fundingAccountOptions()}
                        value={() => row().accountId}
                        onChange={(v) => {
                          updateFundingRow(row().uid, { accountId: v });
                        }}
                      />
                    </View>
                    <View class={isPhoneTier() ? "w-full" : "w-[126px]"}>
                      <MoneyInput
                        inputTestID={`tx-funding-amount-${idx()}`}
                        cents={() => row().amountCents}
                        symbol={currencySymbol()}
                        minCents={1}
                        onCentsChange={(c) => {
                          updateFundingRow(row().uid, { amountCents: c });
                        }}
                      />
                    </View>
                    <View
                      class={
                        isPhoneTier()
                          ? "flex-row items-center gap-2 w-full"
                          : "flex-row items-center gap-2"
                      }
                    >
                      <View class={isPhoneTier() ? "flex-1" : "w-[110px]"}>
                        <Input
                          testID={`tx-funding-label-${idx()}`}
                          value={row().label}
                          placeholder="标签（可选）"
                          class="h-8 rounded-[6px] border border-border/80 bg-card px-2 text-[12px] text-foreground focus:border-primary focus:outline-2 focus:outline-ring/70 placeholder:text-muted-foreground"
                          onChange={(e: { value?: string; text?: string }) => {
                            updateFundingRow(row().uid, {
                              label: String(e.value ?? e.text ?? ""),
                            });
                          }}
                        />
                      </View>
                      <Button
                        testID={`tx-funding-remove-${idx()}`}
                        focusable={false}
                        disabled={fundingRows().length <= 2}
                        class={`rounded-[6px] items-center justify-center hover:bg-destructive/12 disabled:opacity-30 ${
                          isPhoneTier() ? "w-12 h-12" : "w-7 h-8"
                        }`}
                        onPress={() => {
                          removeFundingRow(row().uid);
                        }}
                      >
                        <Text class="text-[12px] text-destructive">×</Text>
                      </Button>
                    </View>
                  </View>
                )}
              </Each>

              <View class="flex-row items-center justify-between gap-2 pt-1">
                <Button
                  testID="tx-funding-add-row"
                  focusable={false}
                  class="h-7 px-2.5 rounded-[6px] border border-border bg-card items-center justify-center hover:bg-accent"
                  onPress={addFundingRow}
                >
                  <Text class="text-[11px] text-foreground whitespace-nowrap">+ 添加出资行</Text>
                </Button>
                <Text
                  testID="tx-funding-summary"
                  class={`text-[11px] tabular-nums ${
                    fundingDeltaCents() === 0 && fundingSumCents() > 0
                      ? "text-success"
                      : "text-warning"
                  }`}
                >
                  合计 {formatAmount(fundingSumCents(), activeCurrency())} · 差额{" "}
                  {formatAmount(fundingDeltaCents(), activeCurrency())}
                </Text>
              </View>
            </View>
          </If>
        </View>
      </If>

      <Field label={t("transactions.form.note")}>
        <Input
          testID="tx-form-note"
          value={note()}
          placeholder={t("transactions.form.notePlaceholder")}
          class="min-h-8 py-1 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground focus:border-primary focus:outline-2 focus:outline-ring/70 placeholder:text-muted-foreground"
          onChange={(e: { value?: string; text?: string }) => {
            note.set(String(e.value ?? e.text ?? ""));
            dirty.set(true);
          }}
        />
      </Field>

      <If when={errorText() !== null}>
        <View
          testID="tx-form-error"
          class="rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 py-2"
        >
          <Text class="text-[12px] text-destructive">{errorText() ?? ""}</Text>
        </View>
      </If>
    </View>
  );

  return (
    <AppDialog
      name="tx-form"
      testID="tx-form-dialog"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <View
        class={modalCardClass(isEditing() ? "w-[560px]" : "w-[680px]")}
        style={modalCardStyle(dialogDesktopWidth(), 680)}
      >
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between gap-2">
          <Text testID="tx-form-title" class="text-[15px] font-semibold text-card-foreground">
            {titleText()}
          </Text>
          <Button
            testID="tx-form-close"
            focusable={false}
            class="w-7 h-7 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={() => {
              props.onClose();
            }}
          >
            <Text class="text-[14px] text-muted-foreground">×</Text>
          </Button>
        </View>

        <If
          when={showDesktopSidebar()}
          else={
            <Scroll
              class={isPhoneTier() ? "flex-1 min-h-0 px-5 py-4" : "px-5 py-4"}
              style={isPhoneTier() ? undefined : { height: desktopBodyHeight() }}
            >
              {renderFormFields()}
            </Scroll>
          }
        >
          <View class="flex-row min-h-0">
            <View
              testID="tx-form-kind-sidebar"
              class="w-[156px] shrink-0 border-r border-border bg-muted/20"
            >
              <Scroll style={{ height: desktopBodyHeight() }} class="pl-2 pr-2.5 py-3">
                <Tabs
                  orientation="vertical"
                  accessibilityLabel={t("transactions.create.title")}
                  class="gap-3"
                  indicatorClass="-left-1 w-[2px] rounded-full bg-primary"
                >
                  {FORM_MODE_GROUPS.map((group) => (
                    <View class="gap-1">
                      <Text class="px-2 text-[11px] font-semibold text-muted-foreground">
                        {t(group.labelKey)}
                      </Text>
                      <View class="gap-0.5">
                        {group.items.map((item) => {
                          const selected = () => formMode() === item.mode;
                          const hint = () => tabShortcutHint(2, shortcutIndexForMode(item.mode));
                          return (
                            <Tab
                              testID={`tx-form-kind-${item.mode}`}
                              accessibilityLabel={modeLabel(item.mode)}
                              selected={selected()}
                              class={`min-h-8 py-1 w-full px-2.5 rounded-[6px] flex-row items-center justify-between gap-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-ring/70 ${
                                selected() ? "bg-accent/60" : "hover:bg-accent/40"
                              }`}
                              onPress={() => {
                                selectFormMode(item.mode);
                              }}
                            >
                              <View class="flex-row items-center gap-2 min-w-0 flex-1">
                                <View class={`w-2 h-2 rounded-full shrink-0 ${item.dotClass}`} />
                                <Text
                                  class={`text-[12px] truncate ${
                                    selected()
                                      ? "font-semibold text-foreground"
                                      : "text-secondary-foreground"
                                  }`}
                                >
                                  {modeLabel(item.mode)}
                                </Text>
                              </View>
                              <If when={showShortcutHints() && hint() !== null}>
                                <Text
                                  class={`text-[10px] whitespace-nowrap shrink-0 ${
                                    selected()
                                      ? "text-muted-foreground"
                                      : "text-muted-foreground/70"
                                  }`}
                                >
                                  {hint()}
                                </Text>
                              </If>
                            </Tab>
                          );
                        })}
                      </View>
                    </View>
                  ))}
                </Tabs>
              </Scroll>
            </View>
            <Scroll style={{ height: desktopBodyHeight() }} class="flex-1 min-w-0 px-5 py-4">
              {renderFormFields()}
            </Scroll>
          </View>
        </If>

        <View class="px-5 py-3 border-t border-border bg-background/40 flex-row items-center justify-end gap-2">
          <Button
            testID="tx-form-cancel"
            focusable={false}
            class={`${touchControlHeight("min-h-8 py-1")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
            onPress={() => {
              props.onClose();
            }}
          >
            <Text class="text-[12px] text-secondary-foreground">
              {t("transactions.deleteDialog.cancel")}
            </Text>
          </Button>
          <Button
            testID="tx-form-submit"
            focusable={false}
            disabled={submitting()}
            class={`${touchControlHeight("min-h-8 py-1")} px-4 rounded-[6px] bg-primary flex-row items-center justify-center gap-1.5 disabled:opacity-50`}
            onPress={() => {
              void handleSubmit();
            }}
          >
            <View class="flex-row items-baseline gap-1.5">
              <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                {submitting()
                  ? "提交中…"
                  : isEditing()
                    ? t("settings.categories.form.save")
                    : t("transactions.create.button")}
              </Text>
              <If when={showShortcutHints() && !submitting()}>
                <Text class="text-[10px] text-primary-foreground/75 whitespace-nowrap">
                  {submitShortcutHint()}
                </Text>
              </If>
            </View>
          </Button>
        </View>
      </View>
    </AppDialog>
  );
}
