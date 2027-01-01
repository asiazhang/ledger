import { Canvas, Scroll, Text, View, type CanvasRenderingContext2D } from "nsh";
import { Button } from "nsh/base";
import { t } from "nsh/i18n";
import {
  AppDialog,
  MODAL_WHEEL_LINE_HEIGHT_PX,
  ModalCard,
  scrollWheelLineHeight,
  withAlpha,
} from "../../components";
import { isPhoneTier, touchControlHeight } from "../../state/responsive";
import { themeToken } from "../../theme";

function drawFlowCurve(cx: CanvasRenderingContext2D, w: number, h: number): void {
  if (w <= 0 || h <= 0) return;
  cx.clearRect(0, 0, w, h);

  const primary = themeToken("primary");
  const success = themeToken("success");
  const warning = themeToken("warning");
  const midY = h / 2;
  const rows = [
    { y: h * 0.2, color: primary },
    { y: midY, color: success },
    { y: h * 0.8, color: warning },
  ];

  for (const r of rows) {
    cx.beginPath();
    cx.moveTo(2, r.y);
    cx.bezierCurveTo(w * 0.55, r.y, w * 0.55, midY, w - 8, midY);
    cx.strokeStyle = withAlpha(r.color, 0.72);
    cx.lineWidth = 2;
    cx.lineCap = "round";
    cx.stroke();
  }

  cx.beginPath();
  cx.moveTo(w - 11, midY - 4);
  cx.lineTo(w - 5, midY);
  cx.lineTo(w - 11, midY + 4);
  cx.strokeStyle = primary;
  cx.lineWidth = 2;
  cx.lineCap = "round";
  cx.lineJoin = "round";
  cx.stroke();
}

export function SavingsGoalGuideModal(props: {
  open: () => boolean;
  showScheduledShortcut: () => boolean;
  onOpenChange: (next: boolean) => void;
  onGoTransactions: () => void;
  onGoScheduled: () => void;
}) {
  return (
    <AppDialog
      name="savings-goal-guide"
      testID="savings-goal-guide-modal"
      open={props.open}
      onOpenChange={props.onOpenChange}
    >
      <ModalCard testID="savings-goal-guide-modal-card" width={540}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between">
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("savingsGoals.guide.title")}
          </Text>
          <Button
            class="w-8 h-8 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={() => props.onOpenChange(false)}
          >
            <Text class="text-[16px] text-muted-foreground">×</Text>
          </Button>
        </View>

        <Scroll
          smoothWheel
          wheelLineHeight={scrollWheelLineHeight(MODAL_WHEEL_LINE_HEIGHT_PX)}
          class={isPhoneTier() ? "flex-1 min-h-0 px-4 py-3.5" : "max-h-[540px] px-5 py-4"}
        >
          <View class="gap-3.5 pb-2">
            <View
              testID="savings-guide-model"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-3"
            >
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
                  {t("savingsGoals.guide.modelTitle")}
                </Text>
                <View class="px-2 h-5 rounded-full bg-secondary flex-row items-center shrink-0">
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                    {t("savingsGoals.guide.visualTag")}
                  </Text>
                </View>
              </View>

              <View class="flex-row items-center gap-1.5">
                <View class="flex-1 min-w-0 gap-1.5">
                  <View class="rounded-[8px] border border-border/70 bg-card px-2.5 py-1.5 flex-row items-center gap-1.5">
                    <View class="w-2 h-2 rounded-full bg-primary shrink-0" />
                    <Text class="text-[11px] text-foreground truncate flex-1 min-w-0">
                      {t("savingsGoals.guide.modelBank")}
                    </Text>
                  </View>
                  <View class="rounded-[8px] border border-border/70 bg-card px-2.5 py-1.5 flex-row items-center gap-1.5">
                    <View class="w-2 h-2 rounded-full bg-success shrink-0" />
                    <Text class="text-[11px] text-foreground truncate flex-1 min-w-0">
                      {t("savingsGoals.guide.modelWallet")}
                    </Text>
                  </View>
                  <View class="rounded-[8px] border border-border/70 bg-card px-2.5 py-1.5 flex-row items-center gap-1.5">
                    <View class="w-2 h-2 rounded-full bg-warning shrink-0" />
                    <Text class="text-[11px] text-foreground truncate flex-1 min-w-0">
                      {t("savingsGoals.guide.modelInvest")}
                    </Text>
                  </View>
                </View>

                <View class="shrink-0" style={{ width: 34, height: 84 }}>
                  <Canvas
                    class="w-full h-full"
                    draw={(cx, size) => {
                      drawFlowCurve(cx, size.width, size.height);
                    }}
                  />
                </View>

                <View class="rounded-[10px] border border-primary/35 bg-primary/10 px-3 py-3 items-center justify-center gap-1 shrink-0 min-w-[96px]">
                  <Text class="text-[12px] font-semibold text-primary whitespace-nowrap">
                    {t("savingsGoals.guide.modelGoal")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground text-center">
                    {t("savingsGoals.guide.modelGoalSub")}
                  </Text>
                </View>
              </View>

              <Text class="text-[11px] text-muted-foreground leading-[16px]">
                {t("savingsGoals.guide.modelFoot")}
              </Text>
            </View>

            <View
              testID="savings-guide-flow"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("savingsGoals.guide.flowTitle")}
              </Text>

              <View class="gap-2">
                <View class="rounded-[8px] bg-success/10 px-3 py-2 gap-1.5">
                  <View class="flex-row items-center justify-between gap-2">
                    <Text class="text-[11px] font-semibold text-success">
                      {t("savingsGoals.guide.flowInLabel")}
                    </Text>
                    <Text class="text-[11px] text-success font-medium">↗</Text>
                  </View>
                  <View class="h-2 w-full rounded-full bg-card/80 flex-row overflow-hidden">
                    <View class="h-full bg-success/55" style={{ width: "45%" }} />
                    <View class="h-full bg-success" style={{ width: "30%" }} />
                  </View>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("savingsGoals.guide.flowInHint")}
                  </Text>
                </View>

                <View class="rounded-[8px] bg-warning/10 px-3 py-2 gap-1.5">
                  <View class="flex-row items-center justify-between gap-2">
                    <Text class="text-[11px] font-semibold text-warning">
                      {t("savingsGoals.guide.flowOutLabel")}
                    </Text>
                    <Text class="text-[11px] text-warning font-medium">↘</Text>
                  </View>
                  <View class="h-2 w-full rounded-full bg-card/80 flex-row overflow-hidden">
                    <View class="h-full bg-warning" style={{ width: "45%" }} />
                    <View class="h-full bg-warning/25" style={{ width: "30%" }} />
                  </View>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("savingsGoals.guide.flowOutHint")}
                  </Text>
                </View>
              </View>

              <Text class="text-[11px] text-muted-foreground">
                {t("savingsGoals.guide.flowNote")}
              </Text>
            </View>

            <View
              testID="savings-guide-pace"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("savingsGoals.guide.paceVisualTitle")}
              </Text>

              <View class="flex-row gap-2.5">
                <View class="flex-1 min-w-0 rounded-[8px] border border-primary/30 bg-primary/10 px-2.5 py-2.5 gap-1">
                  <Text class="text-[11px] font-semibold text-primary">
                    {t("savingsGoals.guide.paceOptionManual")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("savingsGoals.guide.paceOptionManualHint")}
                  </Text>
                </View>
                <View class="flex-1 min-w-0 rounded-[8px] border border-border/70 bg-muted/45 px-2.5 py-2.5 gap-1">
                  <Text class="text-[11px] font-semibold text-foreground">
                    {t("savingsGoals.guide.paceOptionPlan")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("savingsGoals.guide.paceOptionPlanHint")}
                  </Text>
                </View>
              </View>

              <View class="rounded-[6px] bg-secondary/50 px-2.5 py-1.5">
                <Text class="text-[11px] text-foreground text-center leading-[16px]">
                  {t("savingsGoals.guide.paceFormula")}
                </Text>
              </View>
            </View>

            <View
              testID="savings-guide-lifecycle"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("savingsGoals.guide.lifecycleTitle")}
              </Text>

              <View class="flex-row items-center justify-between gap-1.5 px-1">
                <View class="flex-1 rounded-full bg-secondary py-1 items-center">
                  <Text class="text-[11px] font-medium text-foreground">
                    {t("savingsGoals.guide.lifecycleActive")}
                  </Text>
                </View>
                <Text class="text-[11px] text-muted-foreground shrink-0">→</Text>
                <View class="flex-1 rounded-full bg-success/15 border border-success/30 py-1 items-center">
                  <Text class="text-[11px] font-medium text-success">
                    {t("savingsGoals.guide.lifecycleAchieved")}
                  </Text>
                </View>
                <Text class="text-[11px] text-muted-foreground shrink-0">→</Text>
                <View class="flex-1 rounded-full bg-muted py-1 items-center">
                  <Text class="text-[11px] font-medium text-muted-foreground">
                    {t("savingsGoals.guide.lifecycleArchived")}
                  </Text>
                </View>
              </View>

              <View class="gap-1.5 pt-0.5">
                <View class="flex-row items-start gap-2">
                  <View class="w-1.5 h-1.5 rounded-full bg-success mt-1.5 shrink-0" />
                  <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
                    {t("savingsGoals.guide.lifecycleAchievedHint")}
                  </Text>
                </View>
                <View class="flex-row items-start gap-2">
                  <View class="w-1.5 h-1.5 rounded-full bg-muted-foreground mt-1.5 shrink-0" />
                  <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
                    {t("savingsGoals.guide.lifecycleArchiveHint")}
                  </Text>
                </View>
                <View class="flex-row items-start gap-2">
                  <View class="w-1.5 h-1.5 rounded-full bg-destructive mt-1.5 shrink-0" />
                  <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">
                    {t("savingsGoals.guide.lifecycleDeleteHint")}
                  </Text>
                </View>
              </View>
            </View>

            <View
              testID="savings-guide-relation"
              class="rounded-[12px] border border-border/80 bg-secondary/25 p-3.5 gap-2"
            >
              <Text class="text-[12px] font-semibold text-muted-foreground">
                {t("savingsGoals.guide.relationTitle")}
              </Text>
              <View class="flex-row gap-2.5">
                <View class="flex-1 min-w-0 rounded-[8px] bg-card border border-border/60 px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-foreground">
                    {t("savingsGoals.guide.relationBudgetTitle")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("savingsGoals.guide.relationBudgetDesc")}
                  </Text>
                </View>
                <View class="flex-1 min-w-0 rounded-[8px] bg-card border border-border/60 px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-primary">
                    {t("savingsGoals.guide.relationNetWorthTitle")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("savingsGoals.guide.relationNetWorthDesc")}
                  </Text>
                </View>
              </View>
            </View>
          </View>
        </Scroll>

        <If
          when={isPhoneTier()}
          else={
            <View class="shrink-0 px-5 py-3 border-t border-border flex-row flex-wrap items-center justify-end gap-2">
              <Button
                class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center`}
                onPress={() => {
                  props.onOpenChange(false);
                  props.onGoTransactions();
                }}
              >
                <Text class="text-[12px] text-secondary-foreground">
                  {t("savingsGoals.actions.goToTransactions")}
                </Text>
              </Button>
              <If when={props.showScheduledShortcut()}>
                <Button
                  class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center`}
                  onPress={() => {
                    props.onOpenChange(false);
                    props.onGoScheduled();
                  }}
                >
                  <Text class="text-[12px] text-secondary-foreground">
                    {t("savingsGoals.actions.goToScheduledTransfers")}
                  </Text>
                </Button>
              </If>
              <Button
                class={`${touchControlHeight("h-8")} px-5 rounded-[6px] bg-primary items-center justify-center`}
                onPress={() => props.onOpenChange(false)}
              >
                <Text class="text-[12px] font-medium text-primary-foreground">
                  {t("savingsGoals.actions.close")}
                </Text>
              </Button>
            </View>
          }
        >
          <View class="shrink-0 px-4 py-3 border-t border-border gap-2">
            <View class="flex-row gap-2">
              <Button
                class="flex-1 min-h-12 py-1 px-3 rounded-[8px] border border-border bg-secondary items-center justify-center"
                onPress={() => {
                  props.onOpenChange(false);
                  props.onGoTransactions();
                }}
              >
                <Text class="text-[12px] text-secondary-foreground whitespace-nowrap">
                  {t("savingsGoals.actions.goToTransactions")}
                </Text>
              </Button>
              <If when={props.showScheduledShortcut()}>
                <Button
                  class="flex-1 min-h-12 py-1 px-3 rounded-[8px] border border-border bg-secondary items-center justify-center"
                  onPress={() => {
                    props.onOpenChange(false);
                    props.onGoScheduled();
                  }}
                >
                  <Text class="text-[12px] text-secondary-foreground whitespace-nowrap">
                    {t("savingsGoals.actions.goToScheduledTransfers")}
                  </Text>
                </Button>
              </If>
            </View>
            <Button
              class="w-full min-h-12 py-1 rounded-[8px] bg-primary items-center justify-center"
              onPress={() => props.onOpenChange(false)}
            >
              <Text class="text-[13px] font-medium text-primary-foreground">
                {t("savingsGoals.actions.close")}
              </Text>
            </Button>
          </View>
        </If>
      </ModalCard>
    </AppDialog>
  );
}
