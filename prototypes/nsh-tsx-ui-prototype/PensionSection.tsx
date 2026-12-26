import { signal, Text, View } from "nsh";
import {
  Button,
  CalendarEntry,
  DatePicker,
  Dialog,
  NumberInput,
  Popover,
  Select,
  Switch,
} from "nsh/base";

const fmt = (cents: number) =>
  "¥" +
  (cents / 100).toLocaleString("zh-CN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function Tag(props: { text: string; tone?: "primary" | "muted" | "success" }) {
  const cls =
    props.tone === "success"
      ? "bg-success/15 text-success"
      : props.tone === "muted"
        ? "bg-muted text-muted-foreground"
        : "bg-primary/15 text-primary";
  return (
    <View class={`rounded px-2 py-0.5 ${cls}`}>
      <Text class="text-xs">{props.text}</Text>
    </View>
  );
}

function Card(props: { title?: string; children: any }) {
  return (
    <View class="flex-1 rounded-[12px] border border-border bg-card p-4 gap-2">
      {props.title ? <Text class="text-sm text-muted-foreground">{props.title}</Text> : null}
      {props.children}
    </View>
  );
}

function BarRow(props: { label: string; amount: string; pct: number; colorClass: string }) {
  return (
    <View class="gap-1.5">
      <View class="flex-row items-baseline justify-between">
        <Text class="text-sm text-foreground">{props.label}</Text>
        <Text class="text-sm font-medium text-foreground">{props.amount}</Text>
      </View>
      <View class="h-2.5 rounded-full bg-muted overflow-hidden flex-row">
        <View
          class={`h-full rounded-full ${props.colorClass}`}
          style={{ width: `${props.pct}%` }}
        />
      </View>
    </View>
  );
}

const MONTHS = [
  "1月",
  "2月",
  "3月",
  "4月",
  "5月",
  "6月",
  "7月",
  "8月",
  "9月",
  "10月",
  "11月",
  "12月",
];

function LegacyMonthPicker(props: {
  value: () => string | null;
  onPick: (v: string | null) => void;
  invalid?: () => boolean;
}) {
  const open = signal(false);
  const initV = props.value();
  const year = signal(initV ? Number(initV.slice(0, 4)) : 1990);
  const cur = () => year();
  return (
    <Popover
      open={open()}
      onOpenChange={(e: any) => {
        if (e.open) {
          const v = props.value();
          if (v) year.set(Number(v.slice(0, 4)));
        }
        open.set(e.open);
      }}
      placement="bottom"
      align="start"
      offset={4}
      popupClass="rounded-lg border border-border bg-popover shadow-xl p-3"
      trigger={
        <View
          role="button"
          class={`flex-row items-center justify-between rounded-md border bg-card px-3 h-9 w-56 ${
            props.invalid?.() ? "border-destructive" : "border-input"
          }`}
        >
          <Text class={props.value() ? "text-sm text-foreground" : "text-sm text-muted-foreground"}>
            {props.value() ?? "选择出生年月"}
          </Text>
          <Text class="text-muted-foreground">▾</Text>
        </View>
      }
    >
      <View class="w-64 gap-2">
        <View class="flex-row items-center justify-between px-1">
          <View
            role="button"
            class="w-8 h-8 items-center justify-center rounded-md hover:bg-accent"
            onPress={() => year.set(cur() - 1)}
          >
            <Text class="text-base text-foreground">‹</Text>
          </View>
          <Text class="text-sm font-medium text-foreground">{cur()} 年</Text>
          <View
            role="button"
            class="w-8 h-8 items-center justify-center rounded-md hover:bg-accent"
            onPress={() => year.set(cur() + 1)}
          >
            <Text class="text-base text-foreground">›</Text>
          </View>
        </View>
        <View class="flex-row flex-wrap">
          {MONTHS.map((m, i) => {
            const sel = props.value() === `${cur()}-${String(i + 1).padStart(2, "0")}`;
            return (
              <View style={{ width: "25%" }} class="p-0.5">
                <View
                  role="button"
                  class={`h-9 items-center justify-center rounded-md ${
                    sel ? "bg-primary" : "hover:bg-accent"
                  }`}
                  onPress={() => {
                    props.onPick(`${year()}-${String(i + 1).padStart(2, "0")}`);
                    open.set(false);
                  }}
                >
                  <Text
                    class={`text-sm ${sel ? "text-primary-foreground font-medium" : "text-foreground"}`}
                  >
                    {m}
                  </Text>
                </View>
              </View>
            );
          })}
        </View>
        {props.value() ? (
          <View
            role="button"
            class="self-start rounded-md px-2 py-1 hover:bg-accent"
            onPress={() => {
              props.onPick(null);
              open.set(false);
            }}
          >
            <Text class="text-sm text-primary">清除</Text>
          </View>
        ) : null}
      </View>
    </Popover>
  );
}

export function PensionSection() {
  const birth = signal<string | null>("1990-06");
  const txDate = signal<string | null>("2026-12-23");
  const city = signal<string>("beijing");
  const months = signal<number | null>(240);
  const employed = signal(true);
  const dialogOpen = signal(false);
  const submitted = signal(false);
  const monthInvalid = () => submitted() && birth() === null;

  const today = "2026-12-23";
  const weekdayCN = ["日", "一", "二", "三", "四", "五", "六"];

  return (
    <View class="gap-4">
      <View class="flex-row items-center justify-between">
        <Text class="text-lg font-semibold text-foreground">养老规划</Text>
        <View class="flex-row gap-2 items-center">
          <Button
            class="rounded-md border border-input bg-card px-3 h-9 items-center justify-center hover:bg-accent"
            onPress={() => dialogOpen.set(true)}
          >
            <Text class="text-sm text-foreground">计算说明</Text>
          </Button>
          <Button class="rounded-md bg-primary px-3 h-9 items-center justify-center active:opacity-80">
            <Text class="text-sm font-medium text-primary-foreground">编辑配置</Text>
          </Button>
        </View>
      </View>

      <View class="flex-row items-center gap-3 rounded-[10px] bg-primary/10 border border-primary/30 px-4 py-3">
        <Text class="text-primary text-base">!</Text>
        <Text class="flex-1 text-sm text-foreground">
          按当前缴满年限测算，基本养老金覆盖退休后支出的 71%；补缴 36 个月可提升至 78%。
        </Text>
        <Button class="rounded-md bg-primary px-3 h-8 items-center justify-center active:opacity-80">
          <Text class="text-sm text-primary-foreground">去完善第 2 步</Text>
        </Button>
      </View>

      <View class="flex-row gap-4">
        <Card title="退休后月均养老金（名义）">
          <Text class="text-2xl font-semibold text-foreground">{fmt(843200)}</Text>
          <Text class="text-xs text-muted-foreground">按今天购买力约 {fmt(521000)}</Text>
        </Card>
        <Card title="预计退休时间">
          <Text class="text-2xl font-semibold text-foreground">2048-03</Text>
          <Text class="text-xs text-muted-foreground">60 岁 2 个月 · 延迟退休新规口径</Text>
        </Card>
        <Card title="退休后月结余（现值）">
          <Text class="text-2xl font-semibold text-destructive">-{fmt(128000)}</Text>
          <Text class="text-xs text-muted-foreground">
            支出 {fmt(649000)} − 养老金 {fmt(521000)}
          </Text>
        </Card>
      </View>

      <View class="flex-row items-stretch gap-3">
        <View class="flex-1 rounded-[10px] border border-border bg-card p-4 gap-1">
          <Text class="text-xs text-muted-foreground">现在 · 36 岁</Text>
          <Text class="text-base font-medium text-foreground">已缴 12 年 3 个月</Text>
          <Text class="text-xs text-muted-foreground">账本预填参考</Text>
        </View>
        <View class="items-center justify-center">
          <Text class="text-lg text-muted-foreground">→</Text>
        </View>
        <View class="flex-1 rounded-[10px] border border-border bg-card p-4 gap-1">
          <Text class="text-xs text-muted-foreground">退休 · 60 岁</Text>
          <Text class="text-base font-medium text-foreground">2048-03 达到法定条件</Text>
          <Text class="text-xs text-muted-foreground">累计缴满 35 年</Text>
        </View>
        <View class="items-center justify-center">
          <Text class="text-lg text-muted-foreground">→</Text>
        </View>
        <View class="flex-1 rounded-[10px] border border-border bg-card p-4 gap-1">
          <Text class="text-xs text-muted-foreground">85 岁终身缺口</Text>
          <Text class="text-base font-medium text-foreground">储备缺口现值 {fmt(41230000)}</Text>
          <View class="flex-row">
            <Tag text="可新建攒钱目标" />
          </View>
        </View>
      </View>

      <View class="rounded-[10px] border border-border bg-card p-4 gap-3">
        <Text class="text-sm font-medium text-foreground">金额对比（名义月均，元）</Text>
        <BarRow label="退休前月支出" amount={fmt(649000)} pct={72} colorClass="bg-chart-2" />
        <BarRow label="退休后养老金总计" amount={fmt(843200)} pct={100} colorClass="bg-primary" />
        <BarRow
          label="当地社平工资"
          amount={fmt(896500)}
          pct={94}
          colorClass="bg-muted-foreground"
        />
      </View>

      <View class="rounded-[10px] border border-border bg-card p-4 gap-3">
        <View class="flex-row items-baseline justify-between">
          <Text class="text-sm font-medium text-foreground">养老金构成</Text>
          <Text class="text-sm text-muted-foreground">合计 {fmt(843200)} / 月</Text>
        </View>
        <View class="h-4 rounded-full overflow-hidden flex-row">
          <View class="h-full bg-primary" style={{ width: "62%" }} />
          <View class="h-full bg-chart-2" style={{ width: "24%" }} />
          <View class="h-full bg-chart-3" style={{ width: "14%" }} />
        </View>
        <View class="flex-row gap-5">
          <View class="flex-row items-center gap-1.5">
            <View class="w-2.5 h-2.5 rounded-full bg-primary" />
            <Text class="text-xs text-foreground">基础养老金 {fmt(522800)} · 62%</Text>
          </View>
          <View class="flex-row items-center gap-1.5">
            <View class="w-2.5 h-2.5 rounded-full bg-chart-2" />
            <Text class="text-xs text-foreground">个人账户 {fmt(202400)} · 24%</Text>
          </View>
          <View class="flex-row items-center gap-1.5">
            <View class="w-2.5 h-2.5 rounded-full bg-chart-3" />
            <Text class="text-xs text-foreground">过渡性 {fmt(118000)} · 14%</Text>
          </View>
        </View>
      </View>

      <View class="rounded-[10px] border border-border bg-card p-4 gap-2">
        <Text class="text-sm font-medium text-foreground">支出覆盖率 82% · 适中区间</Text>
        <View class="relative mt-3 mb-1 h-3">
          <View class="absolute inset-x-0 top-0 h-2.5 rounded-full overflow-hidden flex-row">
            <View class="h-full bg-destructive/25" style={{ width: "40%" }} />
            <View class="h-full bg-primary/30" style={{ width: "35%" }} />
            <View class="h-full bg-success/25" style={{ width: "25%" }} />
          </View>
          <View
            class="absolute w-3.5 h-3.5 rounded-full bg-card border-2 border-primary"
            style={{ left: "82%", top: -2 }}
          />
        </View>
        <View class="flex-row justify-between">
          <Text class="text-xs text-muted-foreground">不足 &lt;60%</Text>
          <Text class="text-xs text-muted-foreground">适中 60–95%</Text>
          <Text class="text-xs text-muted-foreground">宽裕 &gt;95%</Text>
        </View>
      </View>

      <View class="rounded-[10px] border border-border bg-card p-5 gap-4">
        <Text class="text-base font-medium text-foreground">
          第 1 步 · 基本情况（日期控件验证区）
        </Text>

        <View class="gap-1.5">
          <Text class="text-sm text-foreground">出生年月</Text>
          <LegacyMonthPicker value={birth} onPick={(v) => birth.set(v)} invalid={monthInvalid} />
          {monthInvalid() ? (
            <Text class="text-xs text-destructive">请选择出生年月</Text>
          ) : (
            <Text class="text-xs text-muted-foreground">
              当前值：{birth() ?? "（空）"}（对应 type="month" value-format="yyyy-MM"）
            </Text>
          )}
        </View>

        <View class="gap-1.5">
          <Text class="text-sm text-foreground">交易日期（nsh/base DatePicker + 快捷芯片）</Text>
          <View class="flex-row items-center gap-2">
            <DatePicker
              value={txDate()}
              onChange={(e: any) => txDate.set(e.value)}
              cleanable
              dateFormat="%Y-%m-%d"
              popupClass="rounded-xl border border-border bg-popover shadow-xl p-2"
              presetClass="rounded-md px-3 py-2 hover:bg-accent"
              presetStyle={{ fontSize: 13 }}
              presets={[{ label: "今天", value: today }]}
              trigger={
                <View class="flex-row items-center justify-between rounded-md border border-input bg-card px-3 h-9 w-56">
                  <Text
                    class={txDate() ? "text-sm text-foreground" : "text-sm text-muted-foreground"}
                  >
                    {txDate() ?? "选择日期"}
                  </Text>
                  <Text class="text-muted-foreground">▾</Text>
                </View>
              }
              renderItem={(entry: CalendarEntry) => {
                if (entry.kind === "previous")
                  return <Text class="text-base text-foreground">‹</Text>;
                if (entry.kind === "next") return <Text class="text-base text-foreground">›</Text>;
                if (entry.kind === "weekday")
                  return (
                    <Text class="text-xs text-muted-foreground">{weekdayCN[entry.value]}</Text>
                  );
                if (entry.kind === "monthToggle") {
                  return (
                    <Text class="text-sm font-medium text-foreground">
                      {entry.month}月 {entry.year}
                    </Text>
                  );
                }
                if (entry.kind === "yearToggle")
                  return <Text class="text-sm text-foreground">{entry.year}</Text>;
                if (entry.kind === "month")
                  return <Text class="text-sm text-foreground">{entry.value}月</Text>;
                if (entry.kind === "year")
                  return <Text class="text-sm text-foreground">{entry.value}</Text>;
                const sel = entry.date === txDate();
                const isToday = entry.today;
                return (
                  <View
                    class={`w-8 h-8 items-center justify-center rounded-full ${
                      sel ? "bg-primary" : isToday ? "border border-primary" : ""
                    }`}
                  >
                    <Text
                      class={`text-sm ${
                        sel
                          ? "text-primary-foreground font-medium"
                          : entry.outside
                            ? "text-muted-foreground/50"
                            : "text-foreground"
                      }`}
                    >
                      {entry.value}
                    </Text>
                  </View>
                );
              }}
            />
            <View class="flex-row gap-1.5">
              {[
                { label: "今天", v: today },
                { label: "昨天", v: "2026-12-22" },
                { label: "本月1日", v: "2026-12-01" },
              ].map((c) => (
                <View
                  role="button"
                  class={`rounded-full border px-3 h-8 items-center justify-center ${
                    txDate() === c.v
                      ? "border-primary bg-primary/10"
                      : "border-input hover:bg-accent"
                  }`}
                  onPress={() => txDate.set(c.v)}
                >
                  <Text
                    class={`text-xs ${txDate() === c.v ? "text-primary font-medium" : "text-foreground"}`}
                  >
                    {c.label}
                  </Text>
                </View>
              ))}
            </View>
          </View>
          <Text class="text-xs text-muted-foreground">当前值：{txDate() ?? "（已清空）"}</Text>
        </View>

        <View class="flex-row gap-6 flex-wrap">
          <View class="gap-1.5">
            <Text class="text-sm text-foreground">参保城市（Select）</Text>
            <Select
              value={city()}
              onChange={(e: any) => city.set(e.value)}
              items={[
                { value: "beijing", title: "北京" },
                { value: "shanghai", title: "上海" },
                { value: "shenzhen", title: "深圳" },
                { value: "hangzhou", title: "杭州" },
              ]}
              popupClass="rounded-lg border border-border bg-popover shadow-xl p-1"
              itemClass="rounded-md px-3 py-2 hover:bg-accent selected:bg-primary/10"
              trigger={
                <View class="flex-row items-center justify-between rounded-md border border-input bg-card px-3 h-9 w-48">
                  <Text class="text-sm text-foreground">
                    {city() === "beijing"
                      ? "北京"
                      : city() === "shanghai"
                        ? "上海"
                        : city() === "shenzhen"
                          ? "深圳"
                          : "杭州"}
                  </Text>
                  <Text class="text-muted-foreground">▾</Text>
                </View>
              }
            />
          </View>
          <View class="gap-1.5">
            <Text class="text-sm text-foreground">累计缴费月数（NumberInput）</Text>
            <NumberInput
              value={months()}
              onChange={(e: any) => months.set(e.value)}
              min={0}
              max={600}
              step={1}
              inputClass="rounded-md border border-input bg-card px-3 h-9 w-32 text-sm text-foreground"
              incrementButtonClass="rounded-md border border-input bg-card w-9 h-9 items-center justify-center hover:bg-accent"
              decrementButtonClass="rounded-md border border-input bg-card w-9 h-9 items-center justify-center hover:bg-accent"
            />
          </View>
          <View class="gap-1.5">
            <Text class="text-sm text-foreground">当前在职（Switch）</Text>
            <View class="h-9 justify-center">
              <Switch
                checked={employed()}
                onChange={(e: any) => employed.set(e.checked)}
                trackClass="w-11 h-6 rounded-full bg-input checked:bg-primary transition-colors"
                thumbClass="w-5 h-5 rounded-full bg-white shadow"
                thumbStyle={{ margin: 2 }}
              />
            </View>
          </View>
        </View>

        <View class="flex-row items-center gap-3">
          <Button
            class="rounded-md bg-primary px-4 h-9 items-center justify-center active:opacity-80"
            onPress={() => submitted.set(true)}
          >
            <Text class="text-sm font-medium text-primary-foreground">试提交（验证错误态）</Text>
          </Button>
          <Text class="text-xs text-muted-foreground">
            出生年月当前值：{birth() ?? "（空）"} · 城市：{city()} · 月数：{months() ?? "（空）"} ·
            在职：
            {employed() ? "是" : "否"}
          </Text>
        </View>
      </View>

      <Dialog
        open={dialogOpen()}
        onOpenChange={(e: any) => dialogOpen.set(e.open)}
        backdropClass="bg-black/40"
        class="items-center justify-center"
      >
        <View class="w-[440px] rounded-2xl bg-popover border border-border shadow-xl p-5 gap-3">
          <Text class="text-base font-semibold text-foreground">计算说明（Dialog 原型）</Text>
          <Text class="text-sm text-muted-foreground">
            本弹窗由 nsh/base Dialog
            渲染：遮罩、Esc/点外关闭、焦点归还均为框架行为，卡片表面（圆角、内边距、阴影）为原型自写样式——与
            Naive NModal 的差异主要在此层。
          </Text>
          <View class="flex-row justify-end gap-2">
            <Button
              class="rounded-md border border-input bg-card px-3 h-9 items-center justify-center hover:bg-accent"
              onPress={() => dialogOpen.set(false)}
            >
              <Text class="text-sm text-foreground">知道了</Text>
            </Button>
          </View>
        </View>
      </Dialog>
    </View>
  );
}
