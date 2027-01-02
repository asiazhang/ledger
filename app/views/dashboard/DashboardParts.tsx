import { signal, Text, View } from "nsh";
import { Button, Progress } from "nsh/base";
import { t } from "nsh/i18n";
import { amountPrivacyEnabled } from "../../money";
import { AppPopover } from "../../components/AppPopover";
import { isMobileTier, isPhoneTier } from "../../state/responsive";

export function DashboardCard(props: {
  title: any;
  extra?: any;
  testID?: string;
  class?: string;
  bodyClass?: string;
  children: any;
}) {
  const extra = props.extra;
  return (
    <View
      testID={props.testID}
      class={`rounded-[12px] border border-border bg-card min-w-0 ${
        isMobileTier() ? "p-4 gap-3" : "p-3.5 gap-2.5"
      } ${props.class ?? ""}`}
    >
      <View class="min-h-[24px] flex-row flex-wrap items-center justify-between gap-2 min-w-0">
        <View class="flex-row items-center gap-1.5 min-w-0">{props.title}</View>
        <If when={extra !== undefined && extra !== null}>
          <View class="flex-row flex-wrap items-center gap-2 min-w-0 max-w-full">{extra}</View>
        </If>
      </View>
      <View class={`${isMobileTier() ? "gap-2" : "gap-1.5"} min-w-0 ${props.bodyClass ?? ""}`}>
        {props.children}
      </View>
    </View>
  );
}

export function InfoTip(props: {
  name: string;
  text?: string;
  lines?: string[];
  ariaLabel: string;
  testID?: string;
}) {
  const open = signal(false);
  const contentLines = () =>
    props.lines && props.lines.length > 0 ? props.lines : props.text ? [props.text] : [];

  return (
    <AppPopover
      name={`infotip:${props.name}`}
      open={open}
      onOpenChange={(next) => {
        open.set(next);
      }}
      placement="bottom"
      align="start"
      popupClass={`${
        isPhoneTier() ? "max-w-[304px]" : "max-w-[340px]"
      } rounded-[10px] border border-border bg-popover shadow-2xl p-3 gap-1.5`}
      trigger={
        <Button
          testID={props.testID}
          accessibilityLabel={props.ariaLabel}
          class="min-w-5 min-h-5 p-0.5 rounded-full items-center justify-center hover:bg-accent"
        >
          <Text class="text-[12px] text-muted-foreground">ⓘ</Text>
        </Button>
      }
    >
      <View testID={`infotip-body-${props.name}`} class="gap-1.5">
        <Each of={contentLines()} key={(line) => line}>
          {(line) => (
            <Text
              testID={`infotip-content-${props.name}`}
              class="text-[12px] text-popover-foreground leading-[18px]"
            >
              {line()}
            </Text>
          )}
        </Each>
      </View>
    </AppPopover>
  );
}

export function DrillLink(props: { label: string; onPress: () => void; testID?: string }) {
  return (
    <Button
      testID={props.testID}
      class="px-1 py-0.5 rounded-[6px] items-center justify-center hover:bg-accent"
      onPress={props.onPress}
    >
      <Text class="text-[12px] font-medium text-primary">{props.label}</Text>
    </Button>
  );
}

export function SlotAlert(props: {
  message: string;
  onRetry?: () => void;
  retryLabel?: string;
  testID?: string;
  retryTestID?: string;
}) {
  return (
    <View
      testID={props.testID}
      class="rounded-[8px] border border-warning/40 bg-warning/10 px-3 py-2 flex-row flex-wrap items-center justify-between gap-2"
    >
      <Text class="text-[12px] text-warning flex-1 min-w-[140px]">{props.message}</Text>
      <If when={props.onRetry !== undefined}>
        <Button
          testID={props.retryTestID}
          class="min-h-6 py-0.5 px-2 rounded-[6px] border border-warning/40 items-center justify-center hover:bg-warning/15"
          onPress={() => {
            props.onRetry?.();
          }}
        >
          <Text class="text-[11px] font-medium text-warning">
            {props.retryLabel ?? t("common.retry")}
          </Text>
        </Button>
      </If>
    </View>
  );
}

export function SlotSkeleton(props: { rows?: number; height?: number; testID?: string }) {
  const items = () => Array.from({ length: props.rows ?? 2 }, (_, idx) => idx);
  return (
    <View
      testID={props.testID}
      class="gap-2 justify-center"
      style={props.height ? { height: props.height } : undefined}
    >
      <Each of={items()} key={(i) => i}>
        {(i) => (
          <View
            class="h-3.5 rounded-[4px] bg-muted"
            style={{ width: i() === 0 ? "58%" : i() % 2 === 1 ? "92%" : "74%" }}
          />
        )}
      </Each>
    </View>
  );
}

export function StageBadge(props: {
  label: string;
  tone: "success" | "info" | "warning" | "error" | "neutral";
  testID?: string;
}) {
  const badgeBoxClass = () => {
    if (props.tone === "error") return "bg-destructive/15 border-destructive/30";
    if (props.tone === "warning") return "bg-warning/15 border-warning/30";
    if (props.tone === "success") return "bg-success/15 border-success/30";
    if (props.tone === "info") return "bg-info/15 border-info/30";
    return "bg-secondary border-border";
  };
  const badgeTextClass = () => {
    if (props.tone === "error") return "text-destructive";
    if (props.tone === "warning") return "text-warning";
    if (props.tone === "success") return "text-success";
    if (props.tone === "info") return "text-info";
    return "text-muted-foreground";
  };

  return (
    <View
      testID={props.testID}
      class={`px-2 py-0.5 rounded-full border items-center justify-center ${badgeBoxClass()}`}
    >
      <Text class={`text-[11px] font-medium ${badgeTextClass()}`}>{props.label}</Text>
    </View>
  );
}

export function ProgressBar(props: { percentage: number; danger?: boolean; testID?: string }) {
  const clamped = () => (amountPrivacyEnabled() ? 0 : Math.max(0, Math.min(100, props.percentage)));

  return (
    <Progress
      testID={props.testID}
      value={clamped()}
      class="flex-1"
      trackClass="h-2 rounded-full bg-secondary overflow-hidden"
      indicatorClass={`h-full rounded-full ${props.danger ? "bg-destructive" : "bg-primary"}`}
    />
  );
}
