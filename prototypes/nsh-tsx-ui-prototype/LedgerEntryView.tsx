import { cleanup, keymap, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { PinyinCombobox, SingleSelect } from "./controls/PinyinCombobox";
import { stepPeriodValue, UnifiedPeriodPicker } from "./controls/UnifiedPeriodPicker";
import type { PeriodMode } from "./dateUtils";
import { centsToInputText, formatCentsFixed, parseYuanToCents } from "./money";
import { hasOpenOverlay } from "./overlayRegistry";
import { SAMPLE_CATEGORIES } from "./pinyinFilter";

type TxKind = "expense" | "income" | "transfer";

interface EntryRecord {
  id: number;
  kind: TxKind;
  cents: number;
  date: string;
  category: string;
  account: string;
  note: string;
}

const ACCOUNTS = [
  { value: "cmb", title: "招商银行信用卡" },
  { value: "alipay", title: "支付宝余额" },
  { value: "wechat", title: "微信零钱" },
  { value: "cash", title: "现金钱包" },
];

const INITIAL_ENTRIES: EntryRecord[] = [
  {
    id: 1,
    kind: "expense",
    cents: 3850,
    date: "2026-12-26",
    category: "咖啡茶饮",
    account: "微信零钱",
    note: "拿铁 + 牛角包",
  },
  {
    id: 2,
    kind: "expense",
    cents: 12800,
    date: "2026-12-25",
    category: "餐饮美食",
    account: "招商银行信用卡",
    note: "同事午餐",
  },
  {
    id: 3,
    kind: "income",
    cents: 1850000,
    date: "2026-12-15",
    category: "工资收入",
    account: "支付宝余额",
    note: "12月薪资",
  },
];

export function LedgerEntryView() {
  // Top period bar (matches QuickTimeRange spirit, all using UnifiedPeriodPicker!)
  const filterUnit = signal<Exclude<PeriodMode, "date">>("month");
  const filterValue = signal<string | null>("2026-12");

  const isToolbarPeriodDisabled = (unit: Exclude<PeriodMode, "date">, v: string) =>
    unit === "month" ? v > "2026-12" : unit === "quarter" ? v > "2026-Q4" : v > "2026";

  const switchFilterUnit = (unit: Exclude<PeriodMode, "date">) => {
    filterUnit.set(unit);
    if (unit === "month") filterValue.set("2026-12");
    else if (unit === "quarter") filterValue.set("2026-Q4");
    else filterValue.set("2026");
  };

  const stepFilterPeriod = (delta: -1 | 1) => {
    const unit = filterUnit();
    const cur =
      filterValue() ?? (unit === "month" ? "2026-12" : unit === "quarter" ? "2026-Q4" : "2026");
    const next = stepPeriodValue(unit, cur, delta);
    if (isToolbarPeriodDisabled(unit, next)) return;
    filterValue.set(next);
  };

  // Bare-key shortcuts gated by both `when: "notEditing"` and OverlaySuppressionRegistry.
  const unbindModeKeys = [
    keymap.bind("m", () => !hasOpenOverlay() && switchFilterUnit("month"), { when: "notEditing" }),
    keymap.bind("q", () => !hasOpenOverlay() && switchFilterUnit("quarter"), {
      when: "notEditing",
    }),
    keymap.bind("y", () => !hasOpenOverlay() && switchFilterUnit("year"), { when: "notEditing" }),
    keymap.bind("[", () => !hasOpenOverlay() && stepFilterPeriod(-1), { when: "notEditing" }),
    keymap.bind("]", () => !hasOpenOverlay() && stepFilterPeriod(1), { when: "notEditing" }),
  ];
  cleanup(() => {
    for (const u of unbindModeKeys) u();
  });

  // Transaction entry form
  const kind = signal<TxKind>("expense");
  const amountText = signal("128.50");
  const amountError = signal<string | null>(null);
  const txDate = signal<string | null>("2026-12-26");
  const category = signal<string | null>("food");
  const account = signal("cmb");
  const note = signal("");
  const entries = signal<EntryRecord[]>(INITIAL_ENTRIES);
  const toast = signal<string | null>(null);

  const kindMeta = (k: TxKind) => {
    if (k === "expense")
      return {
        label: "支出",
        activeBg: "bg-destructive/15 border-destructive/40",
        text: "text-destructive",
      };
    if (k === "income")
      return { label: "收入", activeBg: "bg-success/15 border-success/40", text: "text-success" };
    return { label: "转账", activeBg: "bg-info/15 border-info/40", text: "text-info" };
  };

  const expenseSum = () =>
    entries().reduce((sum, e) => (e.kind === "expense" ? sum + e.cents : sum), 0);
  const incomeSum = () =>
    entries().reduce((sum, e) => (e.kind === "income" ? sum + e.cents : sum), 0);

  const handleSave = () => {
    const parsed = parseYuanToCents(amountText(), { required: true, minCents: 1 });
    if (!parsed.ok || parsed.cents === null) {
      amountError.set(parsed.error ?? "请输入有效金额");
      return;
    }
    if (!txDate()) {
      toast.set("请选择交易日期");
      return;
    }
    const catLabel = SAMPLE_CATEGORIES.find((c) => c.value === category())?.title ?? "未分类";
    const accLabel = ACCOUNTS.find((a) => a.value === account())?.title ?? "默认账户";
    const next: EntryRecord = {
      id: Date.now(),
      kind: kind(),
      cents: parsed.cents,
      date: txDate() as string,
      category: catLabel,
      account: accLabel,
      note: note().trim() || catLabel,
    };
    entries.set([next, ...entries()]);
    amountText.set("");
    note.set("");
    amountError.set(null);
    toast.set(`已记录 ${formatCentsFixed(parsed.cents)}`);
    setTimeout(() => toast.set(null), 2400);
  };

  return (
    <View class="gap-5">
      {/* Quiet desktop period filter bar */}
      <View class="flex-row flex-wrap items-center justify-between gap-3 rounded-[10px] border border-border/70 bg-card px-3.5 py-2.5">
        <View class="flex-row items-center gap-2.5">
          <View class="flex-row rounded-[6px] border border-border/70 bg-background p-0.5">
            {(
              [
                { id: "month", label: "月", key: "M" },
                { id: "quarter", label: "季", key: "Q" },
                { id: "year", label: "年", key: "Y" },
              ] as { id: Exclude<PeriodMode, "date">; label: string; key: string }[]
            ).map((u) => (
              <View
                role="button"
                class={`flex-row items-center gap-1 rounded-[5px] px-2 h-6 justify-center ${
                  filterUnit() === u.id ? "bg-card border border-border/80" : "hover:bg-accent"
                }`}
                onPress={() => switchFilterUnit(u.id)}
              >
                <Text
                  class={`text-[12px] ${
                    filterUnit() === u.id ? "text-foreground font-medium" : "text-muted-foreground"
                  }`}
                >
                  {u.label}
                </Text>
                <Text class="text-[10px] text-muted-foreground/70">{u.key}</Text>
              </View>
            ))}
          </View>

          <UnifiedPeriodPicker
            mode={filterUnit()}
            name="toolbar-period"
            value={filterValue}
            onChange={(v) => filterValue.set(v)}
            showStepper
            compact
            isDisabled={(v) => isToolbarPeriodDisabled(filterUnit(), v)}
          />

          <Text class="text-[11px] text-muted-foreground/75">[ / ] 翻期</Text>
        </View>

        <View class="flex-row items-center gap-4">
          <View class="flex-row items-baseline gap-1.5">
            <Text class="text-[11px] text-muted-foreground">支出</Text>
            <Text class="text-[13px] font-semibold text-destructive">
              {formatCentsFixed(expenseSum())}
            </Text>
          </View>
          <View class="flex-row items-baseline gap-1.5">
            <Text class="text-[11px] text-muted-foreground">收入</Text>
            <Text class="text-[13px] font-semibold text-success">
              {formatCentsFixed(incomeSum())}
            </Text>
          </View>
        </View>
      </View>

      {/* Main redesigned Transaction Entry card */}
      <View class="items-center">
        <View class="w-full max-w-[600px] rounded-[12px] border border-border/80 bg-card shadow-sm p-5 gap-4">
          {/* Card header + kind switcher */}
          <View class="flex-row items-center justify-between">
            <Text class="text-[15px] font-semibold text-foreground">记一笔</Text>
            <View class="flex-row gap-1">
              {(["expense", "income", "transfer"] as TxKind[]).map((k) => {
                const meta = kindMeta(k);
                const active = kind() === k;
                return (
                  <View
                    role="button"
                    class={`rounded-[6px] border px-3 h-7 items-center justify-center ${
                      active ? meta.activeBg : "border-transparent hover:bg-accent"
                    }`}
                    onPress={() => kind.set(k)}
                  >
                    <Text
                      class={`text-[12px] font-medium ${
                        active ? meta.text : "text-muted-foreground"
                      }`}
                    >
                      {meta.label}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>

          {/* Hero Amount row */}
          <View
            class={`rounded-[8px] border px-3.5 py-2.5 gap-1 bg-background/60 ${
              amountError() ? "border-destructive/80" : "border-border/70"
            }`}
          >
            <View class="flex-row items-baseline gap-2">
              <Text class="text-[20px] font-medium text-muted-foreground">¥</Text>
              <Input
                value={amountText()}
                placeholder="0.00"
                class="flex-1 h-9 text-[26px] font-semibold text-foreground bg-transparent"
                onChange={(e: any) => {
                  const text = String(e.text ?? e.value ?? "");
                  amountText.set(text);
                  const res = parseYuanToCents(text, { allowNegative: false });
                  amountError.set(res.ok ? null : (res.error ?? null));
                }}
                onSubmit={() => handleSave()}
              />
              <Text class="text-[11px] font-medium text-muted-foreground">CNY</Text>
            </View>
            {() =>
              amountError() ? (
                <Text class="text-[11px] text-destructive">{amountError()}</Text>
              ) : null
            }
          </View>

          {/* Compact 2-column form grid (32px height, zero noise) */}
          <View class="flex-row gap-3.5">
            <View class="flex-1 gap-1.5">
              <Text class="text-[12px] text-muted-foreground">日期</Text>
              <UnifiedPeriodPicker
                mode="date"
                name="entry-date"
                value={txDate}
                onChange={(v) => txDate.set(v)}
                showStepper
                isDisabled={(d) => d > "2026-12-28"}
                inputTestID="redesign-date-input"
              />
            </View>

            <View class="flex-1 gap-1.5">
              <Text class="text-[12px] text-muted-foreground">分类（支持拼音）</Text>
              <PinyinCombobox
                name="entry-category"
                items={SAMPLE_CATEGORIES}
                value={category}
                onChange={(v) => category.set(v)}
                placeholder="搜索或拼音…"
              />
            </View>
          </View>

          <View class="flex-row gap-3.5">
            <View class="flex-1 gap-1.5">
              <Text class="text-[12px] text-muted-foreground">账户</Text>
              <SingleSelect
                name="entry-account"
                value={account}
                onChange={(v) => account.set(v)}
                items={ACCOUNTS}
              />
            </View>

            <View class="flex-1 gap-1.5">
              <Text class="text-[12px] text-muted-foreground">备注</Text>
              <View class="flex-row items-center rounded-[6px] border border-border/80 bg-card h-8 px-2.5">
                <Input
                  value={note()}
                  placeholder="可选，如：晚餐"
                  class="flex-1 h-6 text-[13px] text-foreground bg-transparent"
                  onChange={(e: any) => note.set(String(e.text ?? e.value ?? ""))}
                  onSubmit={() => handleSave()}
                />
              </View>
            </View>
          </View>

          {/* Clean footer */}
          <View class="flex-row items-center justify-between pt-2 border-t border-border/70">
            <Text class="text-[11px] text-muted-foreground">
              {() => toast() ?? "点输入框直接展开日历 · 悬停显示清除 · ‹ › 步进"}
            </Text>
            <View class="flex-row items-center gap-2">
              <Button
                class="rounded-[6px] border border-border/80 bg-card px-3 h-8 items-center justify-center hover:bg-accent"
                onPress={() => {
                  amountText.set(centsToInputText(12850));
                  txDate.set("2026-12-26");
                  category.set("food");
                  note.set("");
                  amountError.set(null);
                }}
              >
                <Text class="text-[12px] text-foreground">重置</Text>
              </Button>
              <Button
                class="rounded-[6px] bg-primary px-4 h-8 items-center justify-center active:opacity-85"
                onPress={() => handleSave()}
              >
                <Text class="text-[12px] font-medium text-primary-foreground">保存记录</Text>
              </Button>
            </View>
          </View>
        </View>
      </View>

      {/* Quiet recent records list for tactile feedback */}
      <View class="items-center">
        <View class="w-full max-w-[600px] rounded-[12px] border border-border/70 bg-card overflow-hidden">
          <View class="px-4 py-2.5 border-b border-border/60 flex-row items-center justify-between">
            <Text class="text-[12px] font-medium text-muted-foreground">最近记录</Text>
            <Text class="text-[11px] text-muted-foreground">{entries().length} 笔</Text>
          </View>
          {() =>
            entries().map((item, idx) => (
              <View
                class={`flex-row items-center justify-between px-4 py-2.5 ${
                  idx > 0 ? "border-t border-border/50" : ""
                } hover:bg-accent/50`}
              >
                <View class="flex-row items-center gap-3">
                  <Text class="text-[11px] text-muted-foreground w-[76px]">{item.date}</Text>
                  <View class="gap-0.5">
                    <Text class="text-[13px] font-medium text-foreground">{item.category}</Text>
                    <Text class="text-[11px] text-muted-foreground">
                      {item.account} · {item.note}
                    </Text>
                  </View>
                </View>
                <Text
                  class={`text-[13px] font-semibold ${
                    item.kind === "income"
                      ? "text-success"
                      : item.kind === "expense"
                        ? "text-foreground"
                        : "text-info"
                  }`}
                >
                  {item.kind === "income" ? "+" : item.kind === "expense" ? "-" : ""}
                  {formatCentsFixed(item.cents)}
                </Text>
              </View>
            ))
          }
        </View>
      </View>
    </View>
  );
}
