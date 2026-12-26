import { cleanup, effect, signal, Text, View } from "nsh";
import { Button, Dialog, Input, Popover } from "nsh/base";
import type {
  AccountRecord,
  CategoryRecord,
  LedgerApiClient,
  TransactionKind,
  TransactionRecord,
  UpdateTransactionPayload,
} from "../ledgerApi";
import { createOverlayToken } from "../overlayRegistry";
import { pinyinInitials, type CategoryOption } from "../pinyinFilter";
import { Field } from "./Field";
import { MoneyInput } from "./MoneyInput";
import { PinyinCombobox, SingleSelect } from "./PinyinCombobox";
import { UnifiedPeriodPicker } from "./UnifiedPeriodPicker";

const KIND_LABELS: Record<TransactionKind, string> = {
  expense: "支出",
  income: "收入",
  transfer: "转账",
  refund: "退款",
  buy: "买入",
  sell: "卖出",
  convert: "转换",
  split: "份额调整",
  dividend: "分红",
};

const EDITABLE_KINDS = new Set<TransactionKind>(["expense", "income", "transfer", "refund"]);

export interface TransactionEditModalProps {
  open: () => boolean;
  transactionId: () => string | null;
  api: () => LedgerApiClient;
  categories: () => CategoryRecord[];
  accounts: () => AccountRecord[];
  today?: string;
  onClose: () => void;
  onSaved: (updated: TransactionRecord) => void;
}

export function TransactionEditModal(props: TransactionEditModalProps) {
  const loading = signal(false);
  const saving = signal(false);
  const loadError = signal<string | null>(null);
  const saveError = signal<string | null>(null);
  const loadedTx = signal<TransactionRecord | null>(null);

  const kind = signal<TransactionKind>("expense");
  const cents = signal<number | null>(null);
  const moneyError = signal<string | null>(null);
  const txDate = signal<string | null>(null);
  const dateError = signal<string | null>(null);
  const categoryId = signal<string | null>(null);
  const accountId = signal("");
  const toAccountId = signal("");
  const note = signal("");
  const helpOpen = signal(false);
  const submitted = signal(false);
  const noteFocused = signal(false);

  const dialogOverlay = createOverlayToken("dialog:tx-edit", () => {
    if (!props.open()) return false;
    props.onClose();
    return true;
  });

  const helpOverlay = createOverlayToken("popover:tx-edit-help", () => {
    if (!helpOpen()) return false;
    helpOpen.set(false);
    return true;
  });

  effect(() => {
    dialogOverlay.set(props.open());
    if (!props.open()) {
      helpOpen.set(false);
    }
  });
  effect(() => {
    helpOverlay.set(helpOpen());
  });
  cleanup(() => {
    helpOverlay.set(false);
    dialogOverlay.set(false);
  });

  let fetchGen = 0;
  let lastLoadedKey = "";

  const applyRecord = (tx: TransactionRecord) => {
    loadedTx.set(tx);
    kind.set(tx.kind);
    cents.set(tx.amount_cents);
    moneyError.set(null);
    txDate.set(tx.date);
    dateError.set(null);
    categoryId.set(tx.category_id);
    accountId.set(tx.account_id ?? "");
    toAccountId.set(tx.to_account_id ?? "");
    note.set(tx.note ?? "");
    saveError.set(null);
    submitted.set(false);
  };

  effect(() => {
    const isOpen = props.open();
    const id = props.transactionId();
    if (!isOpen || !id) {
      lastLoadedKey = "";
      return;
    }
    const key = `${id}`;
    if (key === lastLoadedKey) return;
    lastLoadedKey = key;
    const gen = ++fetchGen;
    loading.set(true);
    loadError.set(null);
    saveError.set(null);
    loadedTx.set(null);
    props
      .api()
      .getTransaction(id)
      .then((res) => {
        if (gen !== fetchGen) return;
        applyRecord(res.data);
      })
      .catch((err: unknown) => {
        if (gen !== fetchGen) return;
        loadError.set(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (gen === fetchGen) loading.set(false);
      });
  });

  const categoryOptions = (): CategoryOption[] => {
    const activeKind = kind();
    const showAll = activeKind !== "expense" && activeKind !== "income" && activeKind !== "refund";
    const desiredKind = activeKind === "income" ? "income" : "expense";
    return props
      .categories()
      .filter((c) => !c.is_deleted && (showAll || c.kind === desiredKind))
      .map((c) => ({
        value: c.id,
        title: c.name,
        group: c.kind === "income" ? "收入" : "支出",
        keywords: [pinyinInitials(c.name), c.name],
      }));
  };

  const accountOptions = () =>
    props
      .accounts()
      .filter((a) => !a.is_deleted)
      .map((a) => ({
        value: a.id,
        title: `${a.name}（${a.currency_code}）`,
      }));

  const isInvestmentKind = () => !EDITABLE_KINDS.has(kind());

  const handleSave = async () => {
    const tx = loadedTx();
    if (!tx || saving() || isInvestmentKind()) return;
    submitted.set(true);
    saveError.set(null);

    if (moneyError() || cents() === null || (cents() as number) <= 0) {
      if (!moneyError()) moneyError.set("请输入大于 0 的有效金额");
      return;
    }
    if (!txDate()) {
      dateError.set("请选择交易日期");
      return;
    }
    dateError.set(null);
    if (!accountId()) {
      saveError.set("请选择出资账户");
      return;
    }
    if (kind() === "transfer" && !toAccountId()) {
      saveError.set("转账交易请选择转入账户");
      return;
    }

    const payload: UpdateTransactionPayload = {
      kind: tx.kind,
      amount_cents: cents() as number,
      currency_code: tx.currency_code,
      account_id: accountId() || tx.account_id,
      to_account_id: kind() === "transfer" ? toAccountId() || null : null,
      funding_account_id: tx.funding_account_id,
      category_id: kind() === "transfer" ? null : categoryId(),
      merchant_id: tx.merchant_id,
      policy_id: tx.policy_id,
      loan_id: tx.loan_id,
      refund_of_transaction_id: tx.refund_of_transaction_id,
      note: note().trim() || null,
      source_order_no: tx.source_order_no,
      date: txDate() as string,
    };

    saving.set(true);
    try {
      const res = await props.api().updateTransaction(tx.id, payload);
      props.onSaved(res.data);
      props.onClose();
    } catch (err: unknown) {
      saveError.set(err instanceof Error ? err.message : String(err));
    } finally {
      saving.set(false);
    }
  };

  return (
    <Dialog
      testID="tx-edit-dialog"
      open={props.open()}
      onOpenChange={(e: { open: boolean }) => {
        if (!e.open) props.onClose();
      }}
      backdropClass="bg-black/45"
      class="items-center justify-center"
    >
      <View class="w-[540px] max-w-[94%] rounded-[12px] bg-popover border border-border shadow-2xl p-5 gap-4">
        <View class="flex-row items-center justify-between gap-3 border-b border-border/70 pb-3">
          <View class="gap-0.5">
            <Text class="text-[15px] font-semibold text-foreground">编辑交易</Text>
            <Text class="text-[11px] text-muted-foreground">
              {() => {
                const tx = loadedTx();
                if (!tx) return props.transactionId() ?? "";
                return `${KIND_LABELS[tx.kind]} · ${tx.currency_code} · ${tx.id.slice(0, 12)}`;
              }}
            </Text>
          </View>
          <View
            class={`rounded-full px-2.5 h-6 items-center justify-center border ${
              kind() === "income"
                ? "bg-success/12 border-success/40"
                : kind() === "transfer"
                  ? "bg-info/12 border-info/40"
                  : "bg-destructive/12 border-destructive/40"
            }`}
          >
            <Text
              class={`text-[11px] font-medium ${
                kind() === "income"
                  ? "text-success"
                  : kind() === "transfer"
                    ? "text-info"
                    : "text-destructive"
              }`}
            >
              {KIND_LABELS[kind()]}
            </Text>
          </View>
        </View>

        {() => {
          if (loading()) {
            return (
              <View class="py-10 items-center justify-center">
                <Text class="text-xs text-muted-foreground">正在加载交易明细…</Text>
              </View>
            );
          }
          if (loadError()) {
            return (
              <View class="rounded-[8px] border border-destructive/50 bg-destructive/10 p-3 gap-1">
                <Text class="text-xs font-medium text-destructive">加载失败</Text>
                <Text class="text-xs text-destructive">{loadError()}</Text>
              </View>
            );
          }
          if (!loadedTx()) return null;

          return (
            <View class="gap-3.5">
              {isInvestmentKind() ? (
                <View class="rounded-[8px] border border-warning/50 bg-warning/10 p-2.5">
                  <Text class="text-xs text-warning">
                    当前为投资类交易（{KIND_LABELS[kind()]}），本立桩仅验证常规收支与转账编辑契约。
                  </Text>
                </View>
              ) : null}

              <View class="flex-row gap-3">
                <View class="flex-1">
                  <Field label="金额（元）" required error={() => moneyError()}>
                    <MoneyInput
                      cents={cents}
                      onCentsChange={(c) => cents.set(c)}
                      onErrorChange={(err) => moneyError.set(err)}
                      minCents={1}
                      required
                      inputTestID="tx-edit-amount"
                    />
                  </Field>
                </View>
                <View class="flex-1">
                  <Field
                    label="日期"
                    required
                    error={() => (submitted() ? dateError() : dateError())}
                  >
                    <UnifiedPeriodPicker
                      mode="date"
                      name="tx-edit-date"
                      value={txDate}
                      onChange={(v) => {
                        txDate.set(v);
                        if (v) dateError.set(null);
                      }}
                      today={props.today ?? "2025-12-31"}
                      showStepper
                      inputTestID="tx-edit-date-input"
                    />
                  </Field>
                </View>
              </View>

              <View class="flex-row gap-3">
                <View class="flex-1">
                  <Field label="账户" required>
                    <SingleSelect
                      name="tx-edit-account"
                      items={accountOptions()}
                      value={accountId}
                      onChange={(v) => accountId.set(v)}
                    />
                  </Field>
                </View>
                {kind() === "transfer" ? (
                  <View class="flex-1">
                    <Field label="转入账户" required>
                      <SingleSelect
                        name="tx-edit-to-account"
                        items={accountOptions()}
                        value={toAccountId}
                        onChange={(v) => toAccountId.set(v)}
                      />
                    </Field>
                  </View>
                ) : (
                  <View class="flex-1">
                    <Field label="分类（支持拼音检索）">
                      <PinyinCombobox
                        name="tx-edit-category"
                        items={categoryOptions()}
                        value={categoryId}
                        onChange={(v) => categoryId.set(v)}
                        inputTestID="tx-edit-category-input"
                        placeholder="搜索分类或拼音首字母"
                      />
                    </Field>
                  </View>
                )}
              </View>

              <Field label="备注">
                <Input
                  testID="tx-edit-note"
                  value={note()}
                  placeholder="补充商户、商品或备注信息"
                  class={`h-8 rounded-[6px] border px-2.5 text-[13px] text-foreground bg-card ${
                    noteFocused() ? "border-primary/70" : "border-border/80 hover:border-input"
                  }`}
                  onFocus={() => noteFocused.set(true)}
                  onBlur={() => noteFocused.set(false)}
                  onChange={(e: { value?: string; text?: string }) => {
                    note.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>

              {() => {
                const err = saveError();
                if (!err) return null;
                return (
                  <View
                    testID="tx-edit-save-error"
                    class="rounded-[8px] border border-destructive/60 bg-destructive/10 px-3 py-2"
                  >
                    <Text class="text-xs text-destructive">保存失败：{err}</Text>
                  </View>
                );
              }}
            </View>
          );
        }}

        <View class="flex-row items-center justify-between pt-3 border-t border-border/70">
          <Popover
            open={helpOpen()}
            onOpenChange={(e: { open: boolean }) => helpOpen.set(Boolean(e.open))}
            placement="top"
            align="start"
            offset={6}
            closeOnEscape
            closeOnPressOutside
            popupClass="rounded-[10px] border border-border bg-card shadow-xl p-3"
            trigger={
              <Button
                testID="tx-edit-help-btn"
                class="rounded-[6px] border border-border/80 bg-card px-2.5 h-8 items-center justify-center hover:bg-accent"
              >
                <Text class="text-xs text-muted-foreground">字段说明</Text>
              </Button>
            }
          >
            <View class="w-64 gap-1">
              <Text class="text-xs font-medium text-foreground">叠层 Escape 校验</Text>
              <Text class="text-xs text-muted-foreground">
                保存走 PUT /api/v1/transactions/{"{id}"} 全量替换契约；按 Escape
                先收起本说明气泡，再按一次才关闭编辑弹窗。
              </Text>
            </View>
          </Popover>

          <View class="flex-row items-center gap-2">
            <Button
              testID="tx-edit-cancel-btn"
              class="rounded-[6px] border border-border/80 bg-card px-3 h-8 items-center justify-center hover:bg-accent"
              onPress={() => props.onClose()}
            >
              <Text class="text-xs text-foreground">取消</Text>
            </Button>
            <Button
              testID="tx-edit-save-btn"
              disabled={saving() || loading() || !loadedTx() || isInvestmentKind()}
              class="rounded-[6px] bg-primary px-3.5 h-8 items-center justify-center active:opacity-80 disabled:opacity-50"
              onPress={() => void handleSave()}
            >
              <Text class="text-xs font-medium text-primary-foreground">
                {saving() ? "保存中…" : "保存"}
              </Text>
            </Button>
          </View>
        </View>
      </View>
    </Dialog>
  );
}
