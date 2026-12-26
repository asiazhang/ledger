import { cleanup, effect, signal, Text, View } from "nsh";
import { Button, Dialog, Popover } from "nsh/base";
import { Field } from "./controls/Field";
import { CountNumberInput, MoneyInput } from "./controls/MoneyInput";
import { PeriodPicker } from "./controls/PeriodPicker";
import { PinyinCombobox, SingleSelect } from "./controls/PinyinCombobox";
import { isoDateToMs, type PeriodMode } from "./dateUtils";
import { createOverlayToken, openOverlayNames } from "./overlayRegistry";
import { SAMPLE_CATEGORIES } from "./pinyinFilter";

function SectionCard(props: { title: string; subtitle: string; children: any }) {
  return (
    <View class="rounded-[12px] border border-border bg-card p-4 gap-3.5">
      <View class="gap-0.5">
        <Text class="text-[15px] font-semibold text-foreground">{props.title}</Text>
        <Text class="text-xs text-muted-foreground">{props.subtitle}</Text>
      </View>
      {props.children}
    </View>
  );
}

function QuickChip(props: { label: string; active: () => boolean; onPress: () => void }) {
  return (
    <View
      role="button"
      class={`rounded-full border px-2.5 h-7 items-center justify-center ${
        props.active() ? "border-primary bg-primary/12" : "border-input bg-card hover:bg-accent"
      }`}
      onPress={props.onPress}
    >
      <Text class={`text-xs ${props.active() ? "text-primary font-medium" : "text-foreground"}`}>
        {props.label}
      </Text>
    </View>
  );
}

export function ControlsShowcase(props: {
  shortcutCount: () => number;
  lastAction: () => string;
  onAction: (msg: string) => void;
}) {
  const today = "2026-12-26";

  // Unified Date & Period mode switcher (same slot for easy side-by-side comparison)
  const pickerMode = signal<PeriodMode>("date");

  const dateVal = signal<string | null>("2026-12-26");
  const dateMs = signal<number | null>(isoDateToMs("2026-12-26"));
  const dateOpen = signal(false);

  const monthVal = signal<string | null>("2026-12");
  const monthOpen = signal(false);

  const quarterVal = signal<string | null>("2026-Q4");
  const quarterOpen = signal(false);

  const yearVal = signal<string | null>("2026");
  const yearOpen = signal(false);

  const closeAllPeriodPopovers = () => {
    dateOpen.set(false);
    monthOpen.set(false);
    quarterOpen.set(false);
    yearOpen.set(false);
  };

  // Selection / Combobox
  const category = signal<string | null>("food");
  const account = signal<string>("cmb");

  // Money / Number / Validation
  const amountCents = signal<number | null>(12850);
  const amountError = signal<string | null>(null);
  const qty = signal<number | null>(2);
  const submitted = signal(false);

  // Stacked overlays
  const dialogOpen = signal(false);
  const innerPopoverOpen = signal(false);
  const innerMonth = signal<string | null>("2026-11");
  const innerMonthOpen = signal(false);

  const dialogOverlay = createOverlayToken("dialog:edit-tx", () => {
    if (!dialogOpen()) return false;
    dialogOpen.set(false);
    return true;
  });
  effect(() => {
    dialogOverlay.set(dialogOpen());
  });
  cleanup(() => dialogOverlay.set(false));

  const innerPopoverOverlay = createOverlayToken("popover:note-help", () => {
    if (!innerPopoverOpen()) return false;
    innerPopoverOpen.set(false);
    return true;
  });
  effect(() => {
    innerPopoverOverlay.set(innerPopoverOpen());
  });
  cleanup(() => innerPopoverOverlay.set(false));

  const dateExternalError = () => (submitted() && !dateVal() ? "请选择交易日期" : null);
  const monthExternalError = () => (submitted() && !monthVal() ? "请选择账单月份" : null);
  const categoryError = () => (submitted() && !category() ? "请选择分类" : null);
  const amountWarning = () => {
    const c = amountCents();
    return c !== null && c >= 1000000 ? "单笔金额超过 ¥10,000，请核对" : null;
  };

  return (
    <View class="gap-4">
      {/* Section 1: Unified Date & Period Picker */}
      <SectionCard
        title="1. 日期与期间控件（统一槽位切换：日 / 月 / 季 / 年）"
        subtitle="同一位置切换模式对比 AppDatePicker 与 QuickTimeRange：外观（圆角/头栏/底栏/焦点环）、手打解析、键盘导航、清除、禁用边界与快捷芯片。"
      >
        <View class="gap-3">
          <View class="flex-row flex-wrap items-center justify-between gap-2">
            <View class="flex-row rounded-lg border border-border bg-background p-0.5">
              {(
                [
                  { id: "date", label: "日 (date)" },
                  { id: "month", label: "月 (month)" },
                  { id: "quarter", label: "季 (quarter)" },
                  { id: "year", label: "年 (year)" },
                ] as { id: PeriodMode; label: string }[]
              ).map((m) => (
                <View
                  role="button"
                  class={`rounded-md px-3 h-7 items-center justify-center ${
                    pickerMode() === m.id ? "bg-primary" : "hover:bg-accent"
                  }`}
                  onPress={() => {
                    closeAllPeriodPopovers();
                    pickerMode.set(m.id);
                  }}
                >
                  <Text
                    class={`text-xs ${
                      pickerMode() === m.id
                        ? "text-primary-foreground font-medium"
                        : "text-foreground"
                    }`}
                  >
                    {m.label}
                  </Text>
                </View>
              ))}
            </View>
            <View class="rounded bg-muted px-2 py-1">
              <Text class="text-[11px] text-muted-foreground">
                {() =>
                  pickerMode() === "date"
                    ? "底层：nsh/base DatePicker + Input（禁用 2026-12-28 之后）"
                    : "底层：自研 Popover + Input + keymap（禁用 2027 起）"
                }
              </Text>
            </View>
          </View>

          {() => {
            const mode = pickerMode();
            if (mode === "date") {
              return (
                <Field
                  label="交易日期（date + ms 时间戳适配）"
                  required
                  badge="nsh/base DatePicker"
                  helper={() => `ISO=${dateVal() ?? "null"} · ms=${dateMs() ?? "null"}`}
                  error={dateExternalError}
                >
                  <View class="flex-row flex-wrap items-center gap-2">
                    <PeriodPicker
                      mode="date"
                      name="tx-date"
                      today={today}
                      value={dateVal}
                      onChange={(v) => dateVal.set(v)}
                      onTimestampChange={(ms) => dateMs.set(ms)}
                      externalError={dateExternalError}
                      dateMatcher={{ after: "2026-12-28" }}
                      presets={[
                        { label: "今天", value: today },
                        { label: "昨天", value: "2026-12-25" },
                        { label: "本月1日", value: "2026-12-01" },
                      ]}
                      openSignal={{ get: () => dateOpen(), set: (v) => dateOpen.set(v) }}
                      inputTestID="date-input"
                      toggleTestID="date-toggle"
                      clearTestID="date-clear"
                    />
                    <View class="flex-row gap-1.5 items-center">
                      <QuickChip
                        label="今天"
                        active={() => dateVal() === today}
                        onPress={() => {
                          dateVal.set(today);
                          dateMs.set(isoDateToMs(today));
                          dateOpen.set(false);
                          props.onAction("快捷芯片：今天（已收起弹层）");
                        }}
                      />
                      <QuickChip
                        label="昨天"
                        active={() => dateVal() === "2026-12-25"}
                        onPress={() => {
                          dateVal.set("2026-12-25");
                          dateMs.set(isoDateToMs("2026-12-25"));
                          dateOpen.set(false);
                          props.onAction("快捷芯片：昨天（已收起弹层）");
                        }}
                      />
                      <QuickChip
                        label="本月1日"
                        active={() => dateVal() === "2026-12-01"}
                        onPress={() => {
                          dateVal.set("2026-12-01");
                          dateMs.set(isoDateToMs("2026-12-01"));
                          dateOpen.set(false);
                          props.onAction("快捷芯片：本月1日（已收起弹层）");
                        }}
                      />
                    </View>
                  </View>
                </Field>
              );
            }
            if (mode === "month") {
              return (
                <Field
                  label="月度期间（month）"
                  required
                  badge="自研 Popover + 键盘导航"
                  helper={() => `值=${monthVal() ?? "null"} · 上限 2026-12`}
                  error={monthExternalError}
                >
                  <View class="flex-row flex-wrap items-center gap-2">
                    <PeriodPicker
                      mode="month"
                      name="filter-month"
                      value={monthVal}
                      onChange={(v) => monthVal.set(v)}
                      externalError={monthExternalError}
                      isPeriodDisabled={(v) => v > "2026-12"}
                      openSignal={{ get: () => monthOpen(), set: (v) => monthOpen.set(v) }}
                      inputTestID="month-input"
                      toggleTestID="month-toggle"
                      clearTestID="month-clear"
                    />
                    <View class="flex-row gap-1.5 items-center">
                      <QuickChip
                        label="本月"
                        active={() => monthVal() === "2026-12"}
                        onPress={() => {
                          monthVal.set("2026-12");
                          monthOpen.set(false);
                        }}
                      />
                      <QuickChip
                        label="上月"
                        active={() => monthVal() === "2026-11"}
                        onPress={() => {
                          monthVal.set("2026-11");
                          monthOpen.set(false);
                        }}
                      />
                    </View>
                  </View>
                </Field>
              );
            }
            if (mode === "quarter") {
              return (
                <Field
                  label="季度期间（quarter）"
                  badge="自研 Popover + 键盘导航"
                  helper={() => `值=${quarterVal() ?? "null"} · 上限 2026-Q4`}
                >
                  <View class="flex-row flex-wrap items-center gap-2">
                    <PeriodPicker
                      mode="quarter"
                      name="filter-quarter"
                      value={quarterVal}
                      onChange={(v) => quarterVal.set(v)}
                      isPeriodDisabled={(v) => v > "2026-Q4"}
                      openSignal={{ get: () => quarterOpen(), set: (v) => quarterOpen.set(v) }}
                      inputTestID="quarter-input"
                      toggleTestID="quarter-toggle"
                      clearTestID="quarter-clear"
                    />
                    <View class="flex-row gap-1.5 items-center">
                      <QuickChip
                        label="本季"
                        active={() => quarterVal() === "2026-Q4"}
                        onPress={() => {
                          quarterVal.set("2026-Q4");
                          quarterOpen.set(false);
                        }}
                      />
                      <QuickChip
                        label="上季"
                        active={() => quarterVal() === "2026-Q3"}
                        onPress={() => {
                          quarterVal.set("2026-Q3");
                          quarterOpen.set(false);
                        }}
                      />
                    </View>
                  </View>
                </Field>
              );
            }
            return (
              <Field
                label="年度期间（year）"
                badge="自研 Popover + 键盘导航"
                helper={() => `值=${yearVal() ?? "null"} · 上限 2026`}
              >
                <View class="flex-row flex-wrap items-center gap-2">
                  <PeriodPicker
                    mode="year"
                    name="filter-year"
                    value={yearVal}
                    onChange={(v) => yearVal.set(v)}
                    isPeriodDisabled={(v) => v > "2026"}
                    openSignal={{ get: () => yearOpen(), set: (v) => yearOpen.set(v) }}
                    inputTestID="year-input"
                    toggleTestID="year-toggle"
                    clearTestID="year-clear"
                  />
                  <View class="flex-row gap-1.5 items-center">
                    <QuickChip
                      label="今年"
                      active={() => yearVal() === "2026"}
                      onPress={() => {
                        yearVal.set("2026");
                        yearOpen.set(false);
                      }}
                    />
                    <QuickChip
                      label="去年"
                      active={() => yearVal() === "2025"}
                      onPress={() => {
                        yearVal.set("2025");
                        yearOpen.set(false);
                      }}
                    />
                  </View>
                </View>
              </Field>
            );
          }}
        </View>
      </SectionCard>

      {/* Section 2: Selection / Pinyin Combobox */}
      <SectionCard
        title="2. 选择器与拼音检索 Combobox（PinyinSelect 对标）"
        subtitle="nsh/base Combobox 关闭内置过滤（filterable={false}），接管为本仓同款「多词 AND + 汉字子串 + 拼音首字母子序列」。保险缴费项为禁用态演示。"
      >
        <View class="flex-row flex-wrap gap-6 items-start">
          <Field
            label="交易分类（拼音可搜 Combobox）"
            required
            badge="nsh/base Combobox"
            helper={() => {
              const found = SAMPLE_CATEGORIES.find((i) => i.value === category());
              return `当前分类：${found ? `${found.title} (${found.value})` : "（空）"}`;
            }}
            error={categoryError}
          >
            <PinyinCombobox
              name="tx-category"
              items={SAMPLE_CATEGORIES}
              value={category}
              onChange={(v) => category.set(v)}
              invalid={() => Boolean(categoryError())}
              inputTestID="category-combobox"
            />
          </Field>

          <Field
            label="付款账户（单选 Select）"
            badge="nsh/base Select"
            helper={() => `账户 ID：${account()}`}
          >
            <SingleSelect
              name="tx-account"
              value={account}
              onChange={(v) => account.set(v)}
              items={[
                { value: "cmb", title: "招商银行信用卡" },
                { value: "alipay", title: "支付宝余额" },
                { value: "wechat", title: "微信零钱" },
                { value: "cash", title: "现金钱包" },
                { value: "frozen", title: "已停用账户", disabled: true },
              ]}
            />
          </Field>
        </View>
      </SectionCard>

      {/* Section 3: Money / NumberInput / Validation */}
      <SectionCard
        title="3. 金额输入、数值步进与表单校验态"
        subtitle="nsh/base NumberInput 无小数精度/自定义 format-parse 钩子，金额输入采用自研 <Input> + 整数分解析（输入超 2 位小数或负数即时报红，修正后即时清除）。"
      >
        <View class="flex-row flex-wrap gap-6 items-start">
          <Field
            label="交易金额（整数分语义）"
            required
            badge="自研 Input + money.ts"
            error={() =>
              amountError() ?? (submitted() && amountCents() === null ? "请输入金额" : null)
            }
            warning={amountWarning}
            helper={() => "支持千分位与 ¥ 前缀；试试输入 12.345 或 -5 或 15000"}
          >
            <MoneyInput
              cents={amountCents}
              onCentsChange={(c) => amountCents.set(c)}
              onErrorChange={(e) => amountError.set(e)}
              required
              suffix="CNY"
              inputTestID="money-input"
            />
          </Field>

          <Field
            label="分摊人数（nsh/base NumberInput）"
            badge="NumberInput"
            helper={() => `当前值：${qty() ?? "null"} · 范围 1-20`}
          >
            <CountNumberInput
              value={qty}
              onChange={(v) => qty.set(v)}
              min={1}
              max={20}
              step={1}
              suffix="人"
            />
          </Field>

          <View class="pt-6 flex-row gap-2 items-center">
            <Button
              class="rounded-lg bg-primary px-4 h-9 items-center justify-center active:opacity-80"
              onPress={() => {
                submitted.set(true);
                props.onAction("已触发提交校验");
              }}
            >
              <Text class="text-sm font-medium text-primary-foreground">试提交校验</Text>
            </Button>
            <Button
              class="rounded-lg border border-input bg-card px-3 h-9 items-center justify-center hover:bg-accent"
              onPress={() => {
                submitted.set(false);
                dateVal.set("2026-12-26");
                dateMs.set(isoDateToMs("2026-12-26"));
                monthVal.set("2026-12");
                quarterVal.set("2026-Q4");
                yearVal.set("2026");
                category.set("food");
                amountCents.set(12850);
                amountError.set(null);
                props.onAction("已重置表单状态");
              }}
            >
              <Text class="text-sm text-foreground">重置</Text>
            </Button>
          </View>
        </View>
      </SectionCard>

      {/* Section 4: Overlay Stacking & Suppression */}
      <SectionCard
        title="4. 叠层弹层与 Overlay Suppression 登记表"
        subtitle="全局单键快捷键 `n` 仅在无任何弹层打开时触发；打开 Dialog 后再开内嵌月选择器/气泡，按 Escape 应逐层关闭最顶层。"
      >
        <View class="flex-row flex-wrap items-center justify-between gap-3">
          <View class="flex-row items-center gap-3">
            <Button
              class="rounded-lg border border-input bg-card px-3.5 h-9 items-center justify-center hover:bg-accent"
              onPress={() => dialogOpen.set(true)}
            >
              <Text class="text-sm text-foreground">打开叠层弹窗（Dialog）</Text>
            </Button>
            <View class="rounded-md bg-muted px-2.5 py-1.5">
              <Text class="text-xs text-foreground">
                全局快捷键 n 触发次数：{props.shortcutCount()}
              </Text>
            </View>
          </View>
          <View class="rounded-md border border-border bg-background px-3 py-1.5">
            <Text class="text-xs text-muted-foreground">
              {() => {
                const names = openOverlayNames();
                return names.length === 0
                  ? "Overlay 栈：（空）"
                  : `Overlay 栈：${names.join(" → ")}`;
              }}
            </Text>
          </View>
        </View>
        <Text class="text-[11px] text-muted-foreground">最近动作：{props.lastAction()}</Text>
      </SectionCard>

      {/* Stacked Dialog */}
      <Dialog
        open={dialogOpen()}
        onOpenChange={(e: any) => dialogOpen.set(Boolean(e.open))}
        backdropClass="bg-black/45"
        class="items-center justify-center"
      >
        <View class="w-[500px] rounded-2xl bg-popover border border-border shadow-2xl p-5 gap-4">
          <View class="gap-1">
            <Text class="text-base font-semibold text-foreground">编辑交易（叠层 Dialog）</Text>
            <Text class="text-xs text-muted-foreground">
              先点开下方归属月份或说明气泡，再按 Escape 验证只关闭最顶层，不会穿透关闭本 Dialog。
            </Text>
          </View>

          <Field
            label="归属月份（Dialog 内嵌 PeriodPicker）"
            helper={() => `弹窗内月份：${innerMonth() ?? "null"}`}
          >
            <PeriodPicker
              mode="month"
              name="dialog-month"
              value={innerMonth}
              onChange={(v) => innerMonth.set(v)}
              openSignal={{ get: () => innerMonthOpen(), set: (v) => innerMonthOpen.set(v) }}
              inputTestID="dialog-month-input"
              toggleTestID="dialog-month-toggle"
            />
          </Field>

          <View class="flex-row items-center justify-between pt-2 border-t border-border">
            <Popover
              open={innerPopoverOpen()}
              onOpenChange={(e: any) => innerPopoverOpen.set(Boolean(e.open))}
              placement="top"
              align="start"
              offset={6}
              closeOnEscape
              closeOnPressOutside
              popupClass="rounded-lg border border-border bg-card shadow-xl p-3"
              trigger={
                <Button class="rounded-md border border-input bg-card px-3 h-8 items-center justify-center hover:bg-accent">
                  <Text class="text-xs text-foreground">打开说明气泡</Text>
                </Button>
              }
            >
              <View class="w-60 gap-1">
                <Text class="text-xs font-medium text-foreground">叠层说明气泡</Text>
                <Text class="text-xs text-muted-foreground">
                  当前为第 2 层弹层：按 Escape 应先关闭本气泡，再按一次才关闭 Dialog。
                </Text>
              </View>
            </Popover>

            <View class="flex-row gap-2">
              <Button
                class="rounded-md border border-input bg-card px-3 h-8 items-center justify-center hover:bg-accent"
                onPress={() => dialogOpen.set(false)}
              >
                <Text class="text-xs text-foreground">取消</Text>
              </Button>
              <Button
                class="rounded-md bg-primary px-3 h-8 items-center justify-center active:opacity-80"
                onPress={() => {
                  dialogOpen.set(false);
                  props.onAction("已保存叠层弹窗");
                }}
              >
                <Text class="text-xs font-medium text-primary-foreground">保存</Text>
              </Button>
            </View>
          </View>
        </View>
      </Dialog>
    </View>
  );
}
