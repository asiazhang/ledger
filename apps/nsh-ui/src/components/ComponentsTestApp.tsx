import { cleanup, keymap, mount, setColorScheme, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Area, Bar, Grid, Line, Plot, PlotAxis } from "nsh/base/plot";
import { Window } from "nsh/desktop";
import type { PeriodMode } from "../../dateUtils";
import { amountPrivacyEnabled, formatCentsFixed } from "../../money";
import { hasOpenOverlay, openOverlayNames } from "../../overlayRegistry";
import { isDarkColorScheme } from "../../theme";
import {
  AppDialog,
  AppPopover,
  CountNumberInput,
  Field,
  MoneyInput,
  PinyinCombobox,
  PlotKpiCell,
  PlotLegendDot,
  PlotTooltipCard,
  SingleSelect,
  UnifiedPeriodPicker,
  axisAmountFormatter,
  axisRateFormatter,
  barEndLabelFormatter,
  categoryAxisLabelFormatter,
  chartPalette,
  formatBarEndLabel,
  formatChartAmount,
  formatRateTick,
  linearTicks,
  niceAxisMax,
  pinyinInitials,
  plotA11yLabel,
  plotA11yValue,
  softAreaFill,
  softBarFill,
  type PinyinOption,
} from "./index";

interface SampleBarRow {
  id: string;
  name: string;
  current_cents: number;
}

const SAMPLE_BARS: SampleBarRow[] = [
  { id: "food", name: "餐饮美食", current_cents: 385_000 },
  { id: "housing", name: "居住物业", current_cents: 320_000 },
];

const SAMPLE_LINE = [
  { label: "10月", cents: 1_200_000, rate: 4.5 },
  { label: "11月", cents: 1_800_000, rate: 9.2 },
  { label: "12月", cents: 2_500_000, rate: 15.8 },
];

const SAMPLE_OPTIONS: PinyinOption[] = [
  {
    value: "sams",
    title: "山姆会员商店",
    group: "商户",
    keywords: [pinyinInitials("山姆会员商店"), "costco", "warehouse"],
  },
  {
    value: "starbucks",
    title: "星巴克咖啡",
    group: "商户",
    keywords: [pinyinInitials("星巴克咖啡"), "coffee"],
  },
  {
    value: "cmb",
    title: "招商银行",
    group: "银行",
    keywords: [pinyinInitials("招商银行"), "bank"],
  },
  {
    value: "apple",
    title: "苹果直营店",
    group: "消费",
    disabled: true,
    keywords: [pinyinInitials("苹果直营店"), "apple"],
  },
];

const SAMPLE_ACCOUNTS = [
  { value: "cmb", title: "招商银行" },
  { value: "alipay", title: "支付宝" },
  { value: "wechat", title: "微信支付", disabled: true },
];

export function ComponentsTestApp() {
  const isDark = () => isDarkColorScheme();
  const palette = () => chartPalette();

  const mode = signal<PeriodMode>("date");
  const dateVal = signal<string | null>("2026-12-26");
  const monthVal = signal<string | null>("2026-12");
  const quarterVal = signal<string | null>("2026-Q4");
  const yearVal = signal<string | null>("2026");

  const amountCents = signal<number | null>(12850);
  const amountError = signal<string | null>(null);
  const countVal = signal<number | null>(2);

  const merchant = signal<string | null>(null);
  const account = signal<string>("cmb");

  const dialogOpen = signal(false);
  const innerPopoverOpen = signal(false);
  const shortcutCount = signal(0);

  const masked = () => amountPrivacyEnabled();

  const unbindShortcut = keymap.bind(
    "n",
    () => {
      if (hasOpenOverlay()) return;
      shortcutCount.set(shortcutCount() + 1);
    },
    { when: "notEditing" },
  );
  cleanup(() => unbindShortcut());

  const activePeriodVal = () => {
    const m = mode();
    if (m === "date") return dateVal();
    if (m === "month") return monthVal();
    if (m === "quarter") return quarterVal();
    return yearVal();
  };

  const setActivePeriodVal = (next: string | null) => {
    const m = mode();
    if (m === "date") dateVal.set(next);
    else if (m === "month") monthVal.set(next);
    else if (m === "quarter") quarterVal.set(next);
    else yearVal.set(next);
  };

  const barTotal = SAMPLE_BARS.reduce((sum, row) => sum + row.current_cents, 0);
  const barMax = niceAxisMax(
    SAMPLE_BARS.reduce((max, row) => Math.max(max, row.current_cents), 0),
    1.36,
  );
  const lineDomain: [number, number] = [0, 3_000_000];
  const lineTicks = linearTicks(lineDomain, 3);

  return (
    <View class="flex-1 bg-background p-4 gap-3">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <Text class="text-[14px] font-semibold text-foreground">Components Test Harness</Text>
        <View class="flex-row items-center gap-2">
          <Text testID="theme-palette-readout" class="text-[11px] text-muted-foreground">
            {`${isDark() ? "dark" : "light"}:${palette().primary}:${palette().card}`}
          </Text>
          <Button
            testID="theme-toggle"
            class="h-8 rounded-[6px] border border-border bg-secondary px-2.5 items-center justify-center"
            onPress={() => setColorScheme(isDark() ? "light" : "dark")}
          >
            <Text class="text-[12px] text-foreground">{isDark() ? "Light" : "Dark"}</Text>
          </Button>
          <Button
            testID="privacy-toggle"
            class="h-8 rounded-[6px] border border-border bg-secondary px-2.5 items-center justify-center"
            onPress={() => amountPrivacyEnabled.set(!masked())}
          >
            <Text class="text-[12px] text-foreground">{masked() ? "Mask:ON" : "Mask:OFF"}</Text>
          </Button>
        </View>
      </View>

      <Field
        testID="money-field"
        label="金额"
        required
        badge="分"
        helper={() =>
          amountCents() === null
            ? "未填写"
            : `cents=${amountCents()} (${formatCentsFixed(amountCents() as number)})`
        }
        error={amountError}
        warning={() =>
          amountCents() !== null && (amountCents() as number) >= 1_000_000
            ? "单笔金额超过 ¥1,0000"
            : null
        }
      >
        <View class="flex-row items-center gap-2">
          <View class="w-48">
            <MoneyInput
              cents={amountCents}
              onCentsChange={(next) => amountCents.set(next)}
              onErrorChange={(err) => amountError.set(err)}
              inputTestID="money-input"
              showCentHint
            />
          </View>
          <Button
            testID="money-external-set"
            class="h-8 rounded-[6px] border border-border bg-secondary px-2.5 items-center justify-center"
            onPress={() => amountCents.set(50000)}
          >
            <Text class="text-[12px] text-foreground">设为500</Text>
          </Button>
          <Button
            testID="money-blur-target"
            class="h-8 rounded-[6px] border border-border bg-secondary px-2.5 items-center justify-center"
            onPress={() => undefined}
          >
            <Text class="text-[12px] text-foreground">提交校验</Text>
          </Button>
          <CountNumberInput
            testID="count-input"
            value={countVal}
            onChange={(v) => countVal.set(v)}
          />
        </View>
      </Field>

      <View class="gap-2">
        <View class="flex-row items-center gap-1">
          {(["date", "month", "quarter", "year"] as PeriodMode[]).map((m) => (
            <Button
              testID={`mode-${m}`}
              class={`h-7 rounded-[5px] px-2.5 items-center justify-center ${
                mode() === m ? "bg-primary" : "bg-secondary"
              }`}
              onPress={() => mode.set(m)}
            >
              <Text
                class={`text-[11px] ${
                  mode() === m ? "text-primary-foreground" : "text-foreground"
                }`}
              >
                {m}
              </Text>
            </Button>
          ))}
          <Text testID="period-value" class="text-[12px] text-muted-foreground ml-2">
            {`period=${activePeriodVal() ?? "null"}`}
          </Text>
        </View>
        <View class="w-64">
          {() => (
            <UnifiedPeriodPicker
              mode={mode()}
              name={`harness-${mode()}`}
              today="2026-12-26"
              value={activePeriodVal}
              onChange={setActivePeriodVal}
              showStepper
              isDisabled={(v) =>
                v >
                (mode() === "date"
                  ? "2026-12-28"
                  : mode() === "month"
                    ? "2026-12"
                    : mode() === "quarter"
                      ? "2026-Q4"
                      : "2026")
              }
              inputTestID="period-input"
            />
          )}
        </View>
      </View>

      <View class="flex-row gap-3">
        <View class="flex-1 gap-1">
          <PinyinCombobox
            name="merchant"
            items={SAMPLE_OPTIONS}
            value={merchant}
            onChange={(v) => merchant.set(v)}
            emptyText="未找到匹配商户"
            inputTestID="merchant-combobox"
          />
          <Text testID="merchant-value" class="text-[11px] text-muted-foreground">
            {`merchant=${merchant() ?? "null"}`}
          </Text>
        </View>
        <View class="w-44 gap-1">
          <SingleSelect
            name="account"
            items={SAMPLE_ACCOUNTS}
            value={account}
            onChange={(v) => account.set(v)}
            triggerTestID="account-select"
          />
          <Text testID="account-value" class="text-[11px] text-muted-foreground">
            {`account=${account()}`}
          </Text>
        </View>
      </View>

      <View class="flex-row items-center gap-3">
        <Button
          testID="open-dialog-btn"
          class="h-8 rounded-[6px] border border-border bg-secondary px-3 items-center justify-center"
          onPress={() => dialogOpen.set(true)}
        >
          <Text class="text-[12px] text-foreground">打开弹窗</Text>
        </Button>
        <Text testID="shortcut-count" class="text-[12px] text-muted-foreground">
          {`shortcut=${shortcutCount()}`}
        </Text>
        <Text testID="overlay-stack" class="text-[12px] text-muted-foreground">
          {`stack=${openOverlayNames().join(",") || "empty"}`}
        </Text>
      </View>

      <AppDialog
        name="sample"
        open={dialogOpen}
        onOpenChange={(next) => {
          dialogOpen.set(next);
          if (!next) innerPopoverOpen.set(false);
        }}
        testID="sample-dialog"
      >
        <View class="w-80 rounded-[12px] border border-border bg-popover p-4 gap-3">
          <Text class="text-[14px] font-semibold text-foreground">叠层弹窗</Text>
          <AppPopover
            name="inner-tip"
            open={innerPopoverOpen}
            onOpenChange={(next) => innerPopoverOpen.set(next)}
            trigger={
              <Button
                testID="open-popover-btn"
                class="h-8 rounded-[6px] border border-border bg-secondary px-3 items-center justify-center"
              >
                <Text class="text-[12px] text-foreground">打开气泡</Text>
              </Button>
            }
          >
            <View class="p-2">
              <Text class="text-[12px] text-foreground">内层气泡内容</Text>
            </View>
          </AppPopover>
        </View>
      </AppDialog>

      <View class="gap-2 rounded-[12px] border border-border bg-card p-3">
        <View class="flex-row items-center gap-4">
          <PlotLegendDot color={palette().primary} label="趋势" />
          <PlotKpiCell
            testID="kpi-amount"
            label="当前金额"
            value={formatChartAmount(2_500_000, masked())}
            color={palette().primary}
          />
          <PlotKpiCell
            testID="kpi-rate"
            label="收益率"
            value={formatRateTick(15.8, masked())}
            color={palette().refund}
          />
        </View>
        <Plot
          testID="sample-bar-plot"
          data={SAMPLE_BARS}
          xScale={{ type: "linear", domain: [0, barMax] }}
          yScale={{ type: "band", paddingInner: 0.25, paddingOuter: 0.15 }}
          accessibilityLabel={plotA11yLabel("分类支出", SAMPLE_BARS.length)}
          accessibilityValue={plotA11yValue(
            SAMPLE_BARS[0].name,
            formatBarEndLabel(SAMPLE_BARS[0].current_cents, barTotal, masked()),
          )}
          tooltipContent={
            <PlotTooltipCard
              testID="sample-tooltip"
              title="支出明细"
              rows={[
                {
                  label: "餐饮美食",
                  value: formatChartAmount(385_000, masked()),
                  color: palette().expense,
                  strong: true,
                },
              ]}
            />
          }
          style={{ height: 110, marginLeft: 72, marginRight: 24, marginBottom: 24 }}
        >
          <Bar
            value="current_cents"
            cornerRadii={{ topRight: 4, bottomRight: 4 }}
            backgroundStyle={softBarFill(palette().expense, "to right")}
            label={barEndLabelFormatter<SampleBarRow>((d) => d.current_cents, barTotal, masked())}
            labelStyle={{ paddingLeft: 6, fontSize: 11, color: palette().text }}
          />
          <PlotAxis
            placement="left"
            format={categoryAxisLabelFormatter(SAMPLE_BARS, (d) => d.name)}
            labelStyle={{
              width: 68,
              paddingRight: 8,
              textAlign: "right",
              fontSize: 11,
              color: palette().text,
            }}
          />
          <PlotAxis
            placement="bottom"
            ticks={4}
            format={axisAmountFormatter(masked())}
            labelStyle={{ paddingTop: 6, fontSize: 11, color: palette().ticks }}
          />
        </Plot>

        <Plot
          testID="sample-line-plot"
          data={SAMPLE_LINE}
          xScale={{ type: "point" }}
          yScale={{ type: "linear", domain: lineDomain }}
          y2Scale={{ type: "linear", domain: [0, 20] }}
          style={{ height: 120, marginLeft: 52, marginRight: 52, marginBottom: 24 }}
        >
          <Grid y={lineTicks} style={{ stroke: palette().grid, strokeWidth: 1 }} />
          <Area
            y1="cents"
            backgroundStyle={softAreaFill(palette().primary)}
            hoverDotClass="hidden"
          />
          <Line y="cents" style={{ stroke: palette().primary, strokeWidth: 2 }} />
          <Line y="rate" scale="y2" style={{ stroke: palette().refund, strokeWidth: 2 }} />
          <PlotAxis
            placement="left"
            tickValues={lineTicks}
            format={axisAmountFormatter(masked())}
            labelStyle={{
              width: 48,
              paddingRight: 6,
              textAlign: "right",
              fontSize: 11,
              color: palette().ticks,
            }}
          />
          <PlotAxis
            placement="right"
            scale="y2"
            ticks={4}
            format={axisRateFormatter(masked())}
            labelStyle={{
              width: 48,
              paddingLeft: 6,
              textAlign: "left",
              fontSize: 11,
              color: palette().refund,
            }}
          />
          <PlotAxis
            placement="bottom"
            format={categoryAxisLabelFormatter(SAMPLE_LINE, (d) => d.label)}
            labelStyle={{ paddingTop: 6, fontSize: 11, color: palette().ticks }}
          />
        </Plot>
      </View>
    </View>
  );
}

mount(() => <Window id="main">{ComponentsTestApp}</Window>);
