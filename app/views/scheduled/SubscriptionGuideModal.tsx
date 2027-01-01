import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { AppDialog, ModalCard } from "../../components";
import { t } from "nsh/i18n";
import { isPhoneTier, touchControlHeight } from "../../state/responsive";
import type { ScheduledKind } from "../../types";

export function SubscriptionGuideModal(props: {
  open: () => boolean;
  kind?: () => ScheduledKind;
  onClose: () => void;
}) {
  const actualBars = [0, 0, 100, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  const installmentPeriods = [0, 1, 2, 3, 4, 5];

  const activeKind = (): ScheduledKind => props.kind?.() ?? "subscription";
  const testIdPrefix = () => {
    const k = activeKind();
    if (k === "installment") return "installment-guide";
    if (k === "scheduled_transfer") return "transfer-guide";
    return "subscription-guide";
  };

  const titleText = () => {
    const k = activeKind();
    if (k === "installment") return t("scheduled.installmentGuide.title");
    if (k === "scheduled_transfer") return t("scheduled.transferGuide.title");
    return t("scheduled.guide.title");
  };

  const renderSubscriptionBody = () => (
    <View class="gap-3.5 pb-2">
      <View
        testID="subscription-guide-spend"
        class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-3"
      >
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
            {t("scheduled.guide.spendTitle")}
          </Text>
          <View class="px-2 h-5 rounded-full bg-secondary flex-row items-center shrink-0">
            <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
              {t("scheduled.guide.visualTag")}
            </Text>
          </View>
        </View>

        <View class="rounded-[8px] bg-primary/10 px-3 py-2.5 gap-2">
          <View class="flex-row items-baseline justify-between gap-2">
            <Text class="text-[11px] font-semibold text-primary">
              {t("scheduled.guide.actualLabel")}
            </Text>
            <Text class="text-[10px] text-muted-foreground">{t("scheduled.guide.actualHint")}</Text>
          </View>
          <View class="h-8 flex-row items-end gap-1">
            {actualBars.map((pct) => (
              <View
                class={`flex-1 rounded-t-[3px] ${
                  pct > 0 ? "bg-primary h-full" : "bg-card/80 h-1.5"
                }`}
              />
            ))}
          </View>
          <Text class="text-[10px] text-muted-foreground leading-[14px]">
            {t("scheduled.guide.actualExample")}
          </Text>
        </View>

        <View class="rounded-[8px] bg-success/10 px-3 py-2.5 gap-2">
          <View class="flex-row items-baseline justify-between gap-2">
            <Text class="text-[11px] font-semibold text-success">
              {t("scheduled.guide.projectedLabel")}
            </Text>
            <Text class="text-[10px] text-muted-foreground">
              {t("scheduled.guide.projectedHint")}
            </Text>
          </View>
          <View class="h-8 flex-row items-end gap-1">
            {actualBars.map(() => (
              <View class="flex-1 rounded-t-[3px] bg-success/75 h-3.5" />
            ))}
          </View>
          <Text class="text-[10px] text-muted-foreground leading-[14px]">
            {t("scheduled.guide.projectedExample")}
          </Text>
        </View>
      </View>

      <View
        testID="subscription-guide-exec"
        class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
      >
        <Text class="text-[13px] font-semibold text-foreground">
          {t("scheduled.guide.execTitle")}
        </Text>
        <View class="flex-row gap-2.5">
          <View class="flex-1 min-w-0 rounded-[8px] border border-primary/30 bg-primary/10 px-2.5 py-2.5 gap-1">
            <Text class="text-[11px] font-semibold text-primary">
              {t("scheduled.guide.execStep1")}
            </Text>
            <Text class="text-[10px] text-muted-foreground leading-[14px]">
              {t("scheduled.guide.execStep1Desc")}
            </Text>
          </View>
          <View class="flex-1 min-w-0 rounded-[8px] border border-border/70 bg-muted/45 px-2.5 py-2.5 gap-1">
            <Text class="text-[11px] font-semibold text-foreground">
              {t("scheduled.guide.execStep2")}
            </Text>
            <Text class="text-[10px] text-muted-foreground leading-[14px]">
              {t("scheduled.guide.execStep2Desc")}
            </Text>
          </View>
        </View>
        <Text class="text-[11px] text-muted-foreground leading-[16px]">
          {t("scheduled.guide.execNote")}
        </Text>
      </View>

      <View
        testID="subscription-guide-lifecycle"
        class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
      >
        <Text class="text-[13px] font-semibold text-foreground">
          {t("scheduled.guide.lifecycleTitle")}
        </Text>
        <View class="flex-row items-center justify-between gap-1.5 px-1">
          <View class="flex-1 rounded-full bg-success/15 border border-success/30 py-1 items-center">
            <Text class="text-[11px] font-medium text-success">
              {t("scheduled.guide.statusActive")}
            </Text>
          </View>
          <Text class="text-[11px] text-muted-foreground shrink-0">⇄</Text>
          <View class="flex-1 rounded-full bg-warning/15 border border-warning/30 py-1 items-center">
            <Text class="text-[11px] font-medium text-warning">
              {t("scheduled.guide.statusPaused")}
            </Text>
          </View>
          <Text class="text-[11px] text-muted-foreground shrink-0">→</Text>
          <View class="flex-1 rounded-full bg-muted py-1 items-center">
            <Text class="text-[11px] font-medium text-muted-foreground">
              {t("scheduled.guide.statusCancelled")}
            </Text>
          </View>
        </View>
        <View class="gap-1.5 pt-0.5">
          <View class="flex-row items-start gap-2">
            <View class="w-1.5 h-1.5 rounded-full bg-primary mt-1.5 shrink-0" />
            <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
              {t("scheduled.guide.rulePrice")}
            </Text>
          </View>
          <View class="flex-row items-start gap-2">
            <View class="w-1.5 h-1.5 rounded-full bg-warning mt-1.5 shrink-0" />
            <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
              {t("scheduled.guide.rulePause")}
            </Text>
          </View>
          <View class="flex-row items-start gap-2">
            <View class="w-1.5 h-1.5 rounded-full bg-muted-foreground mt-1.5 shrink-0" />
            <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
              {t("scheduled.guide.ruleCancel")}
            </Text>
          </View>
        </View>
      </View>

      <View
        testID="subscription-guide-scope"
        class="rounded-[12px] border border-border/80 bg-secondary/25 p-3.5 gap-2"
      >
        <Text class="text-[12px] font-semibold text-muted-foreground">
          {t("scheduled.guide.scopeTitle")}
        </Text>
        <View class="gap-1.5">
          <View class="rounded-[8px] bg-card border border-primary/25 px-2.5 py-2 flex-row items-center gap-2">
            <View class="w-2 h-2 rounded-full bg-primary shrink-0" />
            <Text class="text-[11px] font-semibold text-primary shrink-0">
              {t("scheduled.guide.scopeSubTitle")}
            </Text>
            <Text class="text-[10px] text-muted-foreground flex-1 min-w-0">
              {t("scheduled.guide.scopeSubDesc")}
            </Text>
          </View>
          <View class="rounded-[8px] bg-card border border-border/60 px-2.5 py-2 flex-row items-center gap-2">
            <View class="w-2 h-2 rounded-full bg-warning shrink-0" />
            <Text class="text-[11px] font-semibold text-foreground shrink-0">
              {t("scheduled.guide.scopeInstTitle")}
            </Text>
            <Text class="text-[10px] text-muted-foreground flex-1 min-w-0">
              {t("scheduled.guide.scopeInstDesc")}
            </Text>
          </View>
          <View class="rounded-[8px] bg-card border border-border/60 px-2.5 py-2 flex-row items-center gap-2">
            <View class="w-2 h-2 rounded-full bg-success shrink-0" />
            <Text class="text-[11px] font-semibold text-foreground shrink-0">
              {t("scheduled.guide.scopeTransferTitle")}
            </Text>
            <Text class="text-[10px] text-muted-foreground flex-1 min-w-0">
              {t("scheduled.guide.scopeTransferDesc")}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );

  const renderInstallmentBody = () => (
    <View class="gap-3.5 pb-2">
      <View
        testID="installment-guide-split"
        class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-3"
      >
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
            {t("scheduled.installmentGuide.splitTitle")}
          </Text>
          <View class="px-2 h-5 rounded-full bg-secondary flex-row items-center shrink-0">
            <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
              {t("scheduled.installmentGuide.visualTag")}
            </Text>
          </View>
        </View>

        <View class="gap-2">
          <View class="flex-row items-end gap-2 h-14 px-1">
            {installmentPeriods.map((idx) => (
              <View class="flex-1 items-center gap-1 h-full justify-end">
                <View class="w-full rounded-t-[4px] overflow-hidden flex-col">
                  <View class={idx === 5 ? "h-3.5 bg-warning" : "h-3 bg-warning/80"} />
                  <View class={idx === 5 ? "h-7 bg-primary" : "h-6 bg-primary/85"} />
                </View>
              </View>
            ))}
          </View>
          <View class="flex-row items-center justify-between gap-2 px-1">
            <View class="flex-row items-center gap-3">
              <View class="flex-row items-center gap-1">
                <View class="w-2 h-2 rounded-full bg-primary" />
                <Text class="text-[10px] text-muted-foreground">
                  {t("scheduled.installmentGuide.splitLegendPrincipal")}
                </Text>
              </View>
              <View class="flex-row items-center gap-1">
                <View class="w-2 h-2 rounded-full bg-warning" />
                <Text class="text-[10px] text-muted-foreground">
                  {t("scheduled.installmentGuide.splitLegendInterest")}
                </Text>
              </View>
            </View>
            <Text class="text-[10px] text-primary font-medium">
              {t("scheduled.installmentGuide.splitLastTag")}
            </Text>
          </View>
        </View>

        <View class="rounded-[6px] bg-secondary/50 px-2.5 py-1.5">
          <Text class="text-[11px] font-medium text-foreground text-center">
            {t("scheduled.installmentGuide.splitFormula")}
          </Text>
        </View>

        <Text class="text-[11px] text-muted-foreground leading-[16px]">
          {t("scheduled.installmentGuide.splitFoot")}
        </Text>
      </View>

      <View
        testID="installment-guide-exec"
        class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
      >
        <Text class="text-[13px] font-semibold text-foreground">
          {t("scheduled.installmentGuide.execTitle")}
        </Text>
        <View class="flex-row gap-2.5">
          <View class="flex-1 min-w-0 rounded-[8px] border border-primary/30 bg-primary/10 px-2.5 py-2.5 gap-1">
            <Text class="text-[11px] font-semibold text-primary">
              {t("scheduled.installmentGuide.execStep1")}
            </Text>
            <Text class="text-[10px] text-muted-foreground leading-[14px]">
              {t("scheduled.installmentGuide.execStep1Desc")}
            </Text>
          </View>
          <View class="flex-1 min-w-0 rounded-[8px] border border-border/70 bg-muted/45 px-2.5 py-2.5 gap-1">
            <Text class="text-[11px] font-semibold text-foreground">
              {t("scheduled.installmentGuide.execStep2")}
            </Text>
            <Text class="text-[10px] text-muted-foreground leading-[14px]">
              {t("scheduled.installmentGuide.execStep2Desc")}
            </Text>
          </View>
        </View>
        <Text class="text-[11px] text-muted-foreground leading-[16px]">
          {t("scheduled.installmentGuide.execNote")}
        </Text>
      </View>

      <View
        testID="installment-guide-lifecycle"
        class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
      >
        <Text class="text-[13px] font-semibold text-foreground">
          {t("scheduled.installmentGuide.lifecycleTitle")}
        </Text>
        <View class="flex-row items-center justify-between gap-1.5 px-1">
          <View class="flex-1 rounded-full bg-primary/15 border border-primary/30 py-1 items-center">
            <Text class="text-[11px] font-medium text-primary">
              {t("scheduled.installmentGuide.statusActive")}
            </Text>
          </View>
          <Text class="text-[11px] text-muted-foreground shrink-0">⇄</Text>
          <View class="flex-1 rounded-full bg-warning/15 border border-warning/30 py-1 items-center">
            <Text class="text-[11px] font-medium text-warning">
              {t("scheduled.installmentGuide.statusPaused")}
            </Text>
          </View>
          <Text class="text-[11px] text-muted-foreground shrink-0">→</Text>
          <View class="flex-1 rounded-full bg-success/15 border border-success/30 py-1 items-center">
            <Text class="text-[11px] font-medium text-success">
              {t("scheduled.installmentGuide.statusDone")}
            </Text>
          </View>
        </View>
        <View class="gap-1.5 pt-0.5">
          <View class="flex-row items-start gap-2">
            <View class="w-1.5 h-1.5 rounded-full bg-primary mt-1.5 shrink-0" />
            <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
              {t("scheduled.installmentGuide.ruleEdit")}
            </Text>
          </View>
          <View class="flex-row items-start gap-2">
            <View class="w-1.5 h-1.5 rounded-full bg-warning mt-1.5 shrink-0" />
            <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
              {t("scheduled.installmentGuide.rulePause")}
            </Text>
          </View>
          <View class="flex-row items-start gap-2">
            <View class="w-1.5 h-1.5 rounded-full bg-muted-foreground mt-1.5 shrink-0" />
            <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
              {t("scheduled.installmentGuide.ruleCancel")}
            </Text>
          </View>
        </View>
      </View>

      <View
        testID="installment-guide-scope"
        class="rounded-[12px] border border-border/80 bg-secondary/25 p-3.5 gap-2"
      >
        <Text class="text-[12px] font-semibold text-muted-foreground">
          {t("scheduled.installmentGuide.scopeTitle")}
        </Text>
        <View class="gap-1.5">
          <View class="rounded-[8px] bg-card border border-warning/30 px-2.5 py-2 flex-row items-center gap-2">
            <View class="w-2 h-2 rounded-full bg-warning shrink-0" />
            <Text class="text-[11px] font-semibold text-warning shrink-0">
              {t("scheduled.guide.scopeInstTitle")}
            </Text>
            <Text class="text-[10px] text-muted-foreground flex-1 min-w-0">
              {t("scheduled.installmentGuide.scopeInstDesc")}
            </Text>
          </View>
          <View class="rounded-[8px] bg-card border border-border/60 px-2.5 py-2 flex-row items-center gap-2">
            <View class="w-2 h-2 rounded-full bg-primary shrink-0" />
            <Text class="text-[11px] font-semibold text-foreground shrink-0">
              {t("scheduled.guide.scopeSubTitle")}
            </Text>
            <Text class="text-[10px] text-muted-foreground flex-1 min-w-0">
              {t("scheduled.installmentGuide.scopeSubDesc")}
            </Text>
          </View>
          <View class="rounded-[8px] bg-card border border-border/60 px-2.5 py-2 flex-row items-center gap-2">
            <View class="w-2 h-2 rounded-full bg-success shrink-0" />
            <Text class="text-[11px] font-semibold text-foreground shrink-0">
              {t("scheduled.installmentGuide.scopeLoanTitle")}
            </Text>
            <Text class="text-[10px] text-muted-foreground flex-1 min-w-0">
              {t("scheduled.installmentGuide.scopeLoanDesc")}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );

  const renderTransferBody = () => (
    <View class="gap-3.5 pb-2">
      <View
        testID="transfer-guide-flow"
        class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-3"
      >
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
            {t("scheduled.transferGuide.flowTitle")}
          </Text>
          <View class="px-2 h-5 rounded-full bg-secondary flex-row items-center shrink-0">
            <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
              {t("scheduled.transferGuide.visualTag")}
            </Text>
          </View>
        </View>

        <View class="rounded-[8px] bg-success/10 px-3 py-3 flex-row items-center gap-2">
          <View class="flex-1 rounded-[6px] bg-card border border-border/70 py-2 items-center">
            <Text class="text-[12px] font-medium text-foreground">
              {t("scheduled.transferGuide.fromLabel")}
            </Text>
          </View>
          <Text class="text-[16px] font-semibold text-success shrink-0">→</Text>
          <View class="flex-1 rounded-[6px] bg-card border border-success/35 py-2 items-center">
            <Text class="text-[12px] font-medium text-success">
              {t("scheduled.transferGuide.toLabel")}
            </Text>
          </View>
        </View>

        <View class="rounded-[6px] bg-secondary/50 px-2.5 py-1.5">
          <Text class="text-[11px] font-medium text-foreground text-center">
            {t("scheduled.transferGuide.zeroSumNote")}
          </Text>
        </View>

        <View class="rounded-[8px] border border-primary/25 bg-primary/10 px-2.5 py-2">
          <Text class="text-[11px] text-primary leading-[16px]">
            {t("scheduled.transferGuide.goalLinkHint")}
          </Text>
        </View>
      </View>

      <View
        testID="transfer-guide-cycle"
        class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
      >
        <Text class="text-[13px] font-semibold text-foreground">
          {t("scheduled.transferGuide.cycleTitle")}
        </Text>
        <View class="flex-row gap-2.5">
          <View class="flex-1 min-w-0 rounded-[8px] border border-primary/30 bg-primary/10 px-2.5 py-2.5 gap-1">
            <Text class="text-[11px] font-semibold text-primary">
              {t("scheduled.transferGuide.cycleInfinite")}
            </Text>
            <Text class="text-[10px] text-muted-foreground leading-[14px]">
              {t("scheduled.transferGuide.cycleInfiniteDesc")}
            </Text>
          </View>
          <View class="flex-1 min-w-0 rounded-[8px] border border-border/70 bg-muted/45 px-2.5 py-2.5 gap-1">
            <Text class="text-[11px] font-semibold text-foreground">
              {t("scheduled.transferGuide.cycleFixed")}
            </Text>
            <Text class="text-[10px] text-muted-foreground leading-[14px]">
              {t("scheduled.transferGuide.cycleFixedDesc")}
            </Text>
          </View>
        </View>
        <Text class="text-[11px] text-muted-foreground leading-[16px]">
          {t("scheduled.transferGuide.cycleNote")}
        </Text>
      </View>

      <View
        testID="transfer-guide-lifecycle"
        class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
      >
        <Text class="text-[13px] font-semibold text-foreground">
          {t("scheduled.transferGuide.lifecycleTitle")}
        </Text>
        <View class="flex-row items-center justify-between gap-1.5 px-1">
          <View class="flex-1 rounded-full bg-success/15 border border-success/30 py-1 items-center">
            <Text class="text-[11px] font-medium text-success">
              {t("scheduled.transferGuide.statusActive")}
            </Text>
          </View>
          <Text class="text-[11px] text-muted-foreground shrink-0">⇄</Text>
          <View class="flex-1 rounded-full bg-warning/15 border border-warning/30 py-1 items-center">
            <Text class="text-[11px] font-medium text-warning">
              {t("scheduled.transferGuide.statusPaused")}
            </Text>
          </View>
          <Text class="text-[11px] text-muted-foreground shrink-0">→</Text>
          <View class="flex-1 rounded-full bg-muted py-1 items-center">
            <Text class="text-[11px] font-medium text-muted-foreground">
              {t("scheduled.transferGuide.statusCancelled")}
            </Text>
          </View>
        </View>
        <View class="gap-1.5 pt-0.5">
          <View class="flex-row items-start gap-2">
            <View class="w-1.5 h-1.5 rounded-full bg-primary mt-1.5 shrink-0" />
            <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
              {t("scheduled.transferGuide.ruleEdit")}
            </Text>
          </View>
          <View class="flex-row items-start gap-2">
            <View class="w-1.5 h-1.5 rounded-full bg-warning mt-1.5 shrink-0" />
            <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
              {t("scheduled.transferGuide.rulePause")}
            </Text>
          </View>
          <View class="flex-row items-start gap-2">
            <View class="w-1.5 h-1.5 rounded-full bg-muted-foreground mt-1.5 shrink-0" />
            <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
              {t("scheduled.transferGuide.ruleCancel")}
            </Text>
          </View>
        </View>
      </View>

      <View
        testID="transfer-guide-scope"
        class="rounded-[12px] border border-border/80 bg-secondary/25 p-3.5 gap-2"
      >
        <Text class="text-[12px] font-semibold text-muted-foreground">
          {t("scheduled.transferGuide.scopeTitle")}
        </Text>
        <View class="gap-1.5">
          <View class="rounded-[8px] bg-card border border-success/30 px-2.5 py-2 flex-row items-center gap-2">
            <View class="w-2 h-2 rounded-full bg-success shrink-0" />
            <Text class="text-[11px] font-semibold text-success shrink-0">
              {t("scheduled.guide.scopeTransferTitle")}
            </Text>
            <Text class="text-[10px] text-muted-foreground flex-1 min-w-0">
              {t("scheduled.transferGuide.scopeTransferDesc")}
            </Text>
          </View>
          <View class="rounded-[8px] bg-card border border-border/60 px-2.5 py-2 flex-row items-center gap-2">
            <View class="w-2 h-2 rounded-full bg-primary shrink-0" />
            <Text class="text-[11px] font-semibold text-foreground shrink-0">
              {t("scheduled.guide.scopeSubTitle")}
            </Text>
            <Text class="text-[10px] text-muted-foreground flex-1 min-w-0">
              {t("scheduled.transferGuide.scopeSubDesc")}
            </Text>
          </View>
          <View class="rounded-[8px] bg-card border border-border/60 px-2.5 py-2 flex-row items-center gap-2">
            <View class="w-2 h-2 rounded-full bg-warning shrink-0" />
            <Text class="text-[11px] font-semibold text-foreground shrink-0">
              {t("scheduled.guide.scopeInstTitle")}
            </Text>
            <Text class="text-[10px] text-muted-foreground flex-1 min-w-0">
              {t("scheduled.transferGuide.scopeInstDesc")}
            </Text>
          </View>
        </View>
      </View>
    </View>
  );

  return (
    <AppDialog
      name={testIdPrefix()}
      testID={`${testIdPrefix()}-modal`}
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID={`${testIdPrefix()}-modal-card`} width={540}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between">
          <Text class="text-[16px] font-semibold text-card-foreground">{titleText()}</Text>
          <Button
            class="w-8 h-8 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={props.onClose}
          >
            <Text class="text-[16px] text-muted-foreground">×</Text>
          </Button>
        </View>

        <Scroll class={isPhoneTier() ? "flex-1 min-h-0 px-4 py-3.5" : "max-h-[540px] px-5 py-4"}>
          <If when={activeKind() === "installment"}>{renderInstallmentBody()}</If>
          <If when={activeKind() === "scheduled_transfer"}>{renderTransferBody()}</If>
          <If when={activeKind() === "subscription"}>{renderSubscriptionBody()}</If>
        </Scroll>

        <View class="shrink-0 px-4 py-3 border-t border-border flex-row justify-end">
          <Button
            class={
              isPhoneTier()
                ? "w-full min-h-12 py-1 rounded-[8px] bg-primary items-center justify-center"
                : `${touchControlHeight("h-8")} px-5 rounded-[6px] bg-primary items-center justify-center`
            }
            onPress={props.onClose}
          >
            <Text class="text-[13px] font-medium text-primary-foreground">{t("common.close")}</Text>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}
