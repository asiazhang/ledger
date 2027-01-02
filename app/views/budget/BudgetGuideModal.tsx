import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { t } from "nsh/i18n";
import { AppDialog, ModalCard } from "../../components";
import { isPhoneTier } from "../../state/responsive";

export function BudgetGuideModal(props: { open: () => boolean; onClose: () => void }) {
  const monthBars = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];

  return (
    <AppDialog
      name="budget-guide"
      testID="budget-guide-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="budget-guide-modal-card" width={540}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between">
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("budget.guide.title")}
          </Text>
          <Button
            class="w-8 h-8 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={props.onClose}
          >
            <Text class="text-[16px] text-muted-foreground">×</Text>
          </Button>
        </View>

        <Scroll class={isPhoneTier() ? "flex-1 min-h-0 px-4 py-3.5" : "max-h-[540px] px-5 py-4"}>
          <View class="gap-3.5 pb-2">
            <View
              testID="budget-guide-annual"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-3"
            >
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
                  {t("budget.guide.annualTitle")}
                </Text>
                <View class="px-2 h-5 rounded-full bg-secondary flex-row items-center shrink-0">
                  <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                    {t("budget.guide.visualTag")}
                  </Text>
                </View>
              </View>

              <View class="rounded-[8px] bg-primary/10 px-3 py-2.5 gap-2">
                <View class="flex-row items-baseline justify-between gap-2">
                  <Text class="text-[11px] font-semibold text-primary">
                    {t("budget.guide.monthlyLabel")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground tabular-nums">
                    {t("budget.guide.monthlyFormula")}
                  </Text>
                </View>
                <View class="h-6 flex-row items-end gap-1">
                  {monthBars.map(() => (
                    <View class="flex-1 rounded-t-[3px] bg-primary/80 h-full" />
                  ))}
                </View>
              </View>

              <View class="rounded-[8px] bg-success/10 px-3 py-2.5 gap-2">
                <View class="flex-row items-baseline justify-between gap-2">
                  <Text class="text-[11px] font-semibold text-success">
                    {t("budget.guide.yearlyLabel")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground tabular-nums">
                    {t("budget.guide.yearlyFormula")}
                  </Text>
                </View>
                <View class="h-6 w-full rounded-[4px] bg-success/75 justify-center px-2.5">
                  <Text class="text-[10px] font-medium text-primary-foreground tabular-nums">
                    {t("budget.guide.yearlyBarLabel")}
                  </Text>
                </View>
              </View>

              <View class="rounded-[8px] bg-muted/60 px-3 py-2 gap-0.5">
                <Text class="text-[11px] font-medium text-foreground tabular-nums">
                  {t("budget.guide.annualSumFormula")}
                </Text>
                <Text class="text-[10px] text-muted-foreground leading-[14px]">
                  {t("budget.guide.unbudgetedNote")}
                </Text>
              </View>
            </View>

            <View
              testID="budget-guide-hierarchy"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-3"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("budget.guide.hierarchyTitle")}
              </Text>

              <View class="items-center gap-1.5">
                <View class="w-full rounded-[8px] border border-primary/35 bg-primary/10 px-3 py-2 flex-row items-center justify-between gap-2">
                  <Text class="text-[12px] font-semibold text-primary">
                    {t("budget.guide.parentNode")}
                  </Text>
                  <Text class="text-[10px] text-primary/80 tabular-nums">
                    {t("budget.guide.parentNodeHint")}
                  </Text>
                </View>
                <View class="w-full flex-row gap-1.5">
                  <View class="flex-1 items-center">
                    <View class="w-[1px] h-2.5 bg-border" />
                  </View>
                  <View class="flex-1 items-center">
                    <View class="w-[1px] h-2.5 bg-border" />
                  </View>
                  <View class="flex-1 items-center">
                    <View class="w-[1px] h-2.5 bg-border" />
                  </View>
                </View>
                <View class="w-full flex-row gap-1.5">
                  <View class="flex-1 min-w-0 rounded-[8px] border border-border/80 bg-card px-2 py-1.5 items-center gap-0.5">
                    <Text class="text-[11px] font-medium text-foreground">
                      {t("budget.guide.childNodeA")}
                    </Text>
                    <Text class="text-[10px] text-muted-foreground tabular-nums">
                      {t("budget.guide.childNodeAHint")}
                    </Text>
                  </View>
                  <View class="flex-1 min-w-0 rounded-[8px] border border-border/80 bg-card px-2 py-1.5 items-center gap-0.5">
                    <Text class="text-[11px] font-medium text-foreground">
                      {t("budget.guide.childNodeB")}
                    </Text>
                    <Text class="text-[10px] text-muted-foreground tabular-nums">
                      {t("budget.guide.childNodeBHint")}
                    </Text>
                  </View>
                  <View class="flex-1 min-w-0 rounded-[8px] border border-dashed border-border bg-muted/45 px-2 py-1.5 items-center gap-0.5">
                    <Text class="text-[10px] font-medium text-muted-foreground text-center">
                      {t("budget.guide.childNodePool")}
                    </Text>
                    <Text class="text-[10px] text-muted-foreground tabular-nums text-center">
                      {t("budget.guide.childNodePoolHint")}
                    </Text>
                  </View>
                </View>
              </View>

              <View class="flex-row gap-2.5">
                <View class="flex-1 min-w-0 rounded-[8px] bg-muted/60 px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-foreground">
                    {t("budget.guide.rowProgressTitle")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("budget.guide.rowProgressDesc")}
                  </Text>
                </View>
                <View class="flex-1 min-w-0 rounded-[8px] bg-warning/10 border border-warning/25 px-2.5 py-2 gap-0.5">
                  <Text class="text-[11px] font-semibold text-warning">
                    {t("budget.guide.summaryDedupTitle")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("budget.guide.summaryDedupDesc")}
                  </Text>
                </View>
              </View>
            </View>

            <View
              testID="budget-guide-spent"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("budget.guide.spentTitle")}
              </Text>
              <View class="flex-row items-center gap-1.5">
                <View class="flex-1 min-w-0 rounded-[8px] bg-destructive/10 px-2 py-2 items-center">
                  <Text class="text-[11px] font-semibold text-destructive whitespace-nowrap">
                    {t("budget.guide.eqExpense")}
                  </Text>
                </View>
                <Text class="text-[13px] font-semibold text-muted-foreground shrink-0">−</Text>
                <View class="flex-1 min-w-0 rounded-[8px] bg-success/10 px-2 py-2 items-center">
                  <Text class="text-[11px] font-semibold text-success whitespace-nowrap">
                    {t("budget.guide.eqRefund")}
                  </Text>
                </View>
                <Text class="text-[13px] font-semibold text-muted-foreground shrink-0">=</Text>
                <View class="flex-1 min-w-0 rounded-[8px] border border-primary/30 bg-primary/10 px-2 py-2 items-center">
                  <Text class="text-[11px] font-semibold text-primary whitespace-nowrap">
                    {t("budget.guide.eqNet")}
                  </Text>
                </View>
              </View>
              <Text class="text-[11px] text-muted-foreground leading-[16px]">
                {t("budget.guide.spentDesc")}
              </Text>
            </View>

            <View
              testID="budget-guide-review"
              class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5"
            >
              <Text class="text-[13px] font-semibold text-foreground">
                {t("budget.guide.reviewTitle")}
              </Text>
              <View class="flex-row gap-2.5">
                <View class="flex-1 min-w-0 rounded-[8px] border border-primary/30 bg-primary/10 px-2.5 py-2.5 gap-1">
                  <Text class="text-[11px] font-semibold text-primary">
                    {t("budget.guide.currentModeTitle")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("budget.guide.currentModeDesc")}
                  </Text>
                </View>
                <View class="flex-1 min-w-0 rounded-[8px] border border-border/70 bg-muted/45 px-2.5 py-2.5 gap-1">
                  <Text class="text-[11px] font-semibold text-foreground">
                    {t("budget.guide.pastModeTitle")}
                  </Text>
                  <Text class="text-[10px] text-muted-foreground leading-[14px]">
                    {t("budget.guide.pastModeDesc")}
                  </Text>
                </View>
              </View>
            </View>
          </View>
        </Scroll>
      </ModalCard>
    </AppDialog>
  );
}
