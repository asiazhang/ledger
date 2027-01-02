import { cleanup, Scroll, signal, Text, View, windowSize } from "nsh";
import { Button } from "nsh/base";
import { t, type TranslationKey } from "nsh/i18n";
import { ActionIcon, AppDialog, ModalCard } from "../../components";
import { isPhoneTier, showShortcutHints, touchControlHeight } from "../../state/responsive";
import { bindViewShortcuts, GUIDE_SHORTCUT, GUIDE_SHORTCUT_HINT } from "../../state/shortcuts";
import { investmentsActiveTab, type InvestmentsTab } from "./investmentHelpers";

export type InvestmentGuideTab = InvestmentsTab | "instruments";

function SectionTag(props: { label: string }) {
  return (
    <View class="px-2 h-5 rounded-full bg-secondary flex-row items-center shrink-0">
      <Text class="text-[10px] text-muted-foreground whitespace-nowrap">{props.label}</Text>
    </View>
  );
}

function BulletRow(props: { marker: string; text: string; tone?: "primary" | "muted" | "info" }) {
  const dotClass =
    props.tone === "primary"
      ? "bg-primary/15 text-primary"
      : props.tone === "info"
        ? "bg-info/15 text-info"
        : "bg-muted text-muted-foreground";
  return (
    <View class="flex-row items-start gap-2">
      <View class={`w-4 h-4 rounded-full items-center justify-center shrink-0 mt-0.5 ${dotClass}`}>
        <Text class="text-[10px] leading-[10px]">{props.marker}</Text>
      </View>
      <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[16px]">{props.text}</Text>
    </View>
  );
}

function OverviewGuideContent() {
  return (
    <View testID="investment-guide-overview" class="gap-3.5">
      <View class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-3">
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
            {t("investments.guide.overview.compositionTitle")}
          </Text>
          <SectionTag label={t("investments.guide.visualTag")} />
        </View>
        <View class="gap-1.5">
          <View class="h-3 w-full rounded-full overflow-hidden flex-row bg-secondary">
            <View class="h-full bg-info" style={{ width: "35%" }} />
            <View class="h-full bg-primary" style={{ width: "65%" }} />
          </View>
          <View class="flex-row items-center justify-between gap-2">
            <View class="flex-row items-center gap-1.5">
              <View class="w-2.5 h-2.5 rounded-full bg-info" />
              <Text class="text-[11px] text-foreground">
                {t("investments.guide.overview.cashLabel")}
              </Text>
            </View>
            <View class="flex-row items-center gap-1.5">
              <View class="w-2.5 h-2.5 rounded-full bg-primary" />
              <Text class="text-[11px] text-foreground">
                {t("investments.guide.overview.holdingsLabel")}
              </Text>
            </View>
          </View>
        </View>
        <View class="rounded-[8px] bg-muted/60 px-3 py-2">
          <Text class="text-[11px] text-muted-foreground leading-[16px]">
            {t("investments.guide.overview.formulaNote")}
          </Text>
        </View>
      </View>

      <View class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5">
        <Text class="text-[13px] font-semibold text-foreground">
          {t("investments.guide.overview.totalsTitle")}
        </Text>
        <View class="flex-row flex-wrap gap-2">
          <View class="flex-1 min-w-[140px] rounded-[8px] border border-border/70 bg-card p-2.5 gap-1">
            <Text class="text-[11px] font-semibold text-foreground">
              {t("investments.concepts.marketValue")}
            </Text>
            <Text class="text-[10px] text-muted-foreground leading-[14px]">
              {t("investments.guide.overview.marketValueDesc")}
            </Text>
          </View>
          <View class="flex-1 min-w-[140px] rounded-[8px] border border-primary/30 bg-primary/8 p-2.5 gap-1">
            <Text class="text-[11px] font-semibold text-primary">
              {t("investments.concepts.unrealizedPnl")}
            </Text>
            <Text class="text-[10px] text-muted-foreground leading-[14px]">
              {t("investments.guide.overview.unrealizedDesc")}
            </Text>
          </View>
          <View class="flex-1 min-w-[140px] rounded-[8px] border border-success/30 bg-success/8 p-2.5 gap-1">
            <Text class="text-[11px] font-semibold text-success">
              {t("investments.concepts.cumulativePnl")}
            </Text>
            <Text class="text-[10px] text-muted-foreground leading-[14px]">
              {t("investments.guide.overview.cumulativeDesc")}
            </Text>
          </View>
        </View>
      </View>

      <View class="rounded-[12px] border border-border/80 bg-secondary/25 p-3.5 gap-2">
        <Text class="text-[12px] font-semibold text-muted-foreground">
          {t("investments.guide.overview.scopeTitle")}
        </Text>
        <BulletRow marker="•" tone="primary" text={t("investments.guide.overview.scopeHidden")} />
        <BulletRow
          marker="•"
          tone="info"
          text={t("investments.guide.overview.scopeMissingPrice")}
        />
        <BulletRow marker="•" text={t("investments.guide.overview.scopeTrend")} />
      </View>
    </View>
  );
}

function PnlGuideContent() {
  return (
    <View testID="investment-guide-pnl" class="gap-3.5">
      <View class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5">
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
            {t("investments.guide.pnl.ladderTitle")}
          </Text>
          <SectionTag label={t("investments.guide.visualTag")} />
        </View>
        <View class="rounded-[10px] border border-success/35 bg-success/8 p-2.5 gap-2">
          <View class="flex-row flex-wrap items-baseline justify-between gap-1">
            <Text class="text-[12px] font-semibold text-success">
              {t("investments.guide.pnl.tier3Label")}
            </Text>
            <Text class="text-[10px] text-muted-foreground">
              {t("investments.guide.pnl.tier3Desc")}
            </Text>
          </View>
          <View class="rounded-[8px] border border-primary/35 bg-primary/8 p-2.5 gap-2">
            <View class="flex-row flex-wrap items-baseline justify-between gap-1">
              <Text class="text-[12px] font-semibold text-primary">
                {t("investments.guide.pnl.tier2Label")}
              </Text>
              <Text class="text-[10px] text-muted-foreground">
                {t("investments.guide.pnl.tier2Desc")}
              </Text>
            </View>
            <View class="rounded-[6px] border border-info/35 bg-info/10 px-2.5 py-2 gap-0.5">
              <Text class="text-[11px] font-semibold text-info">
                {t("investments.guide.pnl.tier1Label")}
              </Text>
              <Text class="text-[10px] text-muted-foreground">
                {t("investments.guide.pnl.tier1Desc")}
              </Text>
            </View>
          </View>
        </View>
      </View>

      <View class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2">
        <Text class="text-[13px] font-semibold text-foreground">
          {t("investments.guide.pnl.fxTitle")}
        </Text>
        <BulletRow marker="1" tone="primary" text={t("investments.guide.pnl.fxOverview")} />
        <BulletRow marker="2" tone="info" text={t("investments.guide.pnl.fxRealized")} />
        <BulletRow marker="3" text={t("investments.guide.pnl.fxTrend")} />
        <BulletRow marker="4" text={t("investments.guide.pnl.fxMwrGroup")} />
      </View>

      <View class="rounded-[12px] border border-border/80 bg-secondary/25 p-3.5 gap-1.5">
        <Text class="text-[12px] font-semibold text-muted-foreground">
          {t("investments.guide.pnl.mwrTitle")}
        </Text>
        <Text class="text-[11px] text-foreground leading-[16px]">
          {t("investments.guide.pnl.mwrDesc")}
        </Text>
      </View>
    </View>
  );
}

function HoldingsGuideContent() {
  return (
    <View testID="investment-guide-holdings" class="gap-3.5">
      <View class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-3">
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
            {t("investments.guide.holdings.fifoTitle")}
          </Text>
          <SectionTag label={t("investments.guide.visualTag")} />
        </View>
        <View class="flex-row items-stretch gap-2">
          <View class="flex-1 min-w-0 rounded-[8px] border border-warning/40 bg-warning/10 p-2.5 gap-1">
            <Text class="text-[11px] font-semibold text-warning">
              {t("investments.guide.holdings.lot1")}
            </Text>
            <Text class="text-[12px] font-semibold text-foreground tabular-nums">
              {t("investments.guide.holdings.lot1Meta")}
            </Text>
            <Text class="text-[10px] text-muted-foreground">
              {t("investments.guide.holdings.lot1Status")}
            </Text>
          </View>
          <View class="justify-center">
            <Text class="text-[14px] text-muted-foreground">→</Text>
          </View>
          <View class="flex-1 min-w-0 rounded-[8px] border border-primary/35 bg-primary/8 p-2.5 gap-1">
            <Text class="text-[11px] font-semibold text-primary">
              {t("investments.guide.holdings.lot2")}
            </Text>
            <Text class="text-[12px] font-semibold text-foreground tabular-nums">
              {t("investments.guide.holdings.lot2Meta")}
            </Text>
            <Text class="text-[10px] text-muted-foreground">
              {t("investments.guide.holdings.lot2Status")}
            </Text>
          </View>
        </View>
        <View class="rounded-[8px] bg-muted/60 px-3 py-2">
          <Text class="text-[11px] text-muted-foreground leading-[16px]">
            {t("investments.guide.holdings.fifoFoot")}
          </Text>
        </View>
      </View>

      <View class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5">
        <Text class="text-[13px] font-semibold text-foreground">
          {t("investments.guide.holdings.priceTitle")}
        </Text>
        <View class="flex-row flex-wrap gap-2">
          <View class="flex-1 min-w-[135px] rounded-[8px] border border-border/70 bg-card p-2.5 gap-0.5">
            <Text class="text-[11px] font-semibold text-primary">
              {t("investments.guide.holdings.priceFund")}
            </Text>
            <Text class="text-[10px] text-muted-foreground leading-[14px]">
              {t("investments.guide.holdings.priceFundDesc")}
            </Text>
          </View>
          <View class="flex-1 min-w-[135px] rounded-[8px] border border-border/70 bg-card p-2.5 gap-0.5">
            <Text class="text-[11px] font-semibold text-info">
              {t("investments.guide.holdings.priceStock")}
            </Text>
            <Text class="text-[10px] text-muted-foreground leading-[14px]">
              {t("investments.guide.holdings.priceStockDesc")}
            </Text>
          </View>
          <View class="flex-1 min-w-[135px] rounded-[8px] border border-border/70 bg-card p-2.5 gap-0.5">
            <Text class="text-[11px] font-semibold text-warning">
              {t("investments.guide.holdings.priceManual")}
            </Text>
            <Text class="text-[10px] text-muted-foreground leading-[14px]">
              {t("investments.guide.holdings.priceManualDesc")}
            </Text>
          </View>
        </View>
      </View>

      <View class="rounded-[12px] border border-border/80 bg-secondary/25 p-3.5 gap-2">
        <Text class="text-[12px] font-semibold text-muted-foreground">
          {t("investments.guide.holdings.tipsTitle")}
        </Text>
        <BulletRow marker="•" tone="primary" text={t("investments.guide.holdings.tipDrill")} />
        <BulletRow marker="•" tone="info" text={t("investments.guide.holdings.tipSort")} />
        <BulletRow marker="•" text={t("investments.guide.holdings.tipPage")} />
      </View>
    </View>
  );
}

function LedgerGuideContent() {
  const kinds = [
    {
      labelKey: "investments.guide.ledger.kindBuy",
      descKey: "investments.guide.ledger.kindBuyDesc",
      badgeClass: "bg-primary/15 text-primary",
    },
    {
      labelKey: "investments.guide.ledger.kindSell",
      descKey: "investments.guide.ledger.kindSellDesc",
      badgeClass: "bg-destructive/15 text-destructive",
    },
    {
      labelKey: "investments.guide.ledger.kindConvert",
      descKey: "investments.guide.ledger.kindConvertDesc",
      badgeClass: "bg-info/15 text-info",
    },
    {
      labelKey: "investments.guide.ledger.kindSplit",
      descKey: "investments.guide.ledger.kindSplitDesc",
      badgeClass: "bg-warning/15 text-warning",
    },
    {
      labelKey: "investments.guide.ledger.kindDividend",
      descKey: "investments.guide.ledger.kindDividendDesc",
      badgeClass: "bg-success/15 text-success",
    },
  ];
  return (
    <View testID="investment-guide-ledger" class="gap-3.5">
      <View class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5">
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
            {t("investments.guide.ledger.kindsTitle")}
          </Text>
          <SectionTag label={t("investments.guide.visualTag")} />
        </View>
        <View class="gap-1.5">
          {kinds.map((item) => (
            <View class="flex-row items-center gap-2 rounded-[8px] border border-border/60 bg-card px-2.5 py-2">
              <View
                class={`min-w-[44px] px-2 h-5 rounded-[5px] items-center justify-center shrink-0 ${item.badgeClass}`}
              >
                <Text class="text-[10px] font-semibold whitespace-nowrap">
                  {t(item.labelKey as TranslationKey)}
                </Text>
              </View>
              <Text class="text-[11px] text-foreground flex-1 min-w-0 leading-[15px]">
                {t(item.descKey as TranslationKey)}
              </Text>
            </View>
          ))}
        </View>
      </View>

      <View class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-2.5">
        <Text class="text-[13px] font-semibold text-foreground">
          {t("investments.guide.ledger.fundingTitle")}
        </Text>
        <View class="gap-2">
          <View class="rounded-[8px] bg-muted/60 px-3 py-2">
            <Text class="text-[11px] text-foreground">
              {t("investments.guide.ledger.fundingDefault")}
            </Text>
          </View>
          <View class="rounded-[8px] border border-primary/30 bg-primary/8 px-3 py-2 gap-0.5">
            <Text class="text-[11px] font-medium text-primary">
              {t("investments.guide.ledger.fundingCustom")}
            </Text>
            <Text class="text-[10px] text-muted-foreground">
              {t("investments.guide.ledger.fundingFlow")}
            </Text>
          </View>
        </View>
        <Text class="text-[10px] text-muted-foreground leading-[14px]">
          {t("investments.guide.ledger.fundingFoot")}
        </Text>
      </View>

      <View class="rounded-[12px] border border-border/80 bg-secondary/25 p-3.5 gap-2">
        <Text class="text-[12px] font-semibold text-muted-foreground">
          {t("investments.guide.ledger.shortcutsTitle")}
        </Text>
        <BulletRow marker="⌨" tone="primary" text={t("investments.guide.ledger.shortcutKinds")} />
        <BulletRow marker="⌨" tone="info" text={t("investments.guide.ledger.shortcutCreate")} />
        <BulletRow marker="⌨" text={t("investments.guide.ledger.shortcutPeriod")} />
        <BulletRow marker="⌨" text={t("investments.guide.ledger.shortcutNav")} />
      </View>
    </View>
  );
}

function InstrumentsGuideContent() {
  return (
    <View testID="investment-guide-instruments" class="gap-3.5">
      <View class="rounded-[12px] border border-border/80 bg-background/60 p-3.5 gap-3">
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[13px] font-semibold text-foreground flex-1 min-w-0">
            {t("investments.guide.instruments.channelsTitle")}
          </Text>
          <SectionTag label={t("investments.guide.visualTag")} />
        </View>
        <View class="flex-row flex-wrap gap-2">
          <View class="flex-1 min-w-[180px] rounded-[8px] border border-primary/35 bg-primary/8 p-3 gap-1.5">
            <Text class="text-[12px] font-semibold text-primary">
              {t("investments.guide.instruments.autoTitle")}
            </Text>
            <Text class="text-[11px] text-foreground leading-[15px]">
              {t("investments.guide.instruments.autoFund")}
            </Text>
            <Text class="text-[11px] text-foreground leading-[15px]">
              {t("investments.guide.instruments.autoStock")}
            </Text>
          </View>
          <View class="flex-1 min-w-[180px] rounded-[8px] border border-warning/35 bg-warning/10 p-3 gap-1.5">
            <Text class="text-[12px] font-semibold text-warning">
              {t("investments.guide.instruments.manualTitle")}
            </Text>
            <Text class="text-[11px] text-foreground leading-[15px]">
              {t("investments.guide.instruments.manualCustom")}
            </Text>
            <Text class="text-[11px] text-foreground leading-[15px]">
              {t("investments.guide.instruments.manualConstant")}
            </Text>
          </View>
        </View>
      </View>

      <View class="rounded-[12px] border border-border/80 bg-secondary/25 p-3.5 gap-2">
        <Text class="text-[12px] font-semibold text-muted-foreground">
          {t("investments.guide.instruments.lifecycleTitle")}
        </Text>
        <BulletRow marker="•" tone="primary" text={t("investments.guide.instruments.ruleEdit")} />
        <BulletRow marker="•" tone="info" text={t("investments.guide.instruments.ruleDelete")} />
        <BulletRow marker="•" text={t("investments.guide.instruments.ruleClear")} />
        <BulletRow marker="•" text={t("investments.browser.columns.priceSourceTip")} />
      </View>

      <View class="rounded-[12px] border border-border/80 bg-secondary/25 p-3.5 gap-2">
        <Text class="text-[12px] font-semibold text-muted-foreground">
          {t("investments.guide.instruments.shortcutsTitle")}
        </Text>
        <BulletRow
          marker="⌨"
          tone="primary"
          text={t("investments.guide.instruments.shortcutActions")}
        />
        <BulletRow marker="⌨" tone="info" text={t("investments.guide.instruments.shortcutNav")} />
      </View>
    </View>
  );
}

export function InvestmentGuideModal(props: {
  tab: InvestmentGuideTab;
  open: () => boolean;
  onClose: () => void;
}) {
  return (
    <AppDialog
      name={`investment-guide-${props.tab}`}
      testID={`investment-guide-modal-${props.tab}`}
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID={`investment-guide-modal-card-${props.tab}`} width={560}>
        <View class="shrink-0 px-5 py-3.5 border-b border-border flex-row items-center justify-between gap-2">
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t(`investments.guide.${props.tab}.title` as TranslationKey)}
          </Text>
          <Button
            class="w-8 h-8 rounded-[6px] items-center justify-center hover:bg-accent"
            onPress={props.onClose}
          >
            <Text class="text-[16px] text-muted-foreground">×</Text>
          </Button>
        </View>

        <Scroll
          class={isPhoneTier() ? "flex-1 min-h-0 px-4 py-3.5" : "px-5 py-4"}
          style={
            isPhoneTier()
              ? undefined
              : { maxHeight: Math.max(240, Math.min(540, windowSize().height - 180)) }
          }
        >
          <View class="pb-2">
            {props.tab === "overview" ? (
              <OverviewGuideContent />
            ) : props.tab === "pnl" ? (
              <PnlGuideContent />
            ) : props.tab === "holdings" ? (
              <HoldingsGuideContent />
            ) : props.tab === "ledger" ? (
              <LedgerGuideContent />
            ) : (
              <InstrumentsGuideContent />
            )}
          </View>
        </Scroll>

        <View class="shrink-0 px-4 py-3 border-t border-border flex-row justify-end">
          <Button
            testID={`investment-guide-footer-close-${props.tab}`}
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

export function InvestmentGuideButton(props: {
  tab: InvestmentGuideTab;
  testID: string;
  compact?: boolean;
  open?: () => boolean;
  onOpenChange?: (next: boolean) => void;
}) {
  const internalOpen = signal(false);
  const isOpen = () => (props.open ? props.open() : internalOpen());
  const setOpen = (next: boolean) => {
    if (props.onOpenChange) {
      props.onOpenChange(next);
    } else {
      internalOpen.set(next);
    }
  };
  const unbindShortcuts =
    props.tab === "instruments"
      ? () => {}
      : bindViewShortcuts(
          { [GUIDE_SHORTCUT]: () => setOpen(true) },
          { when: () => investmentsActiveTab() === props.tab },
        );
  cleanup(unbindShortcuts);
  return (
    <>
      <Button
        testID={props.testID}
        accessibilityLabel={t(`investments.guide.${props.tab}.title` as TranslationKey)}
        class={
          props.compact
            ? "min-h-8 w-8 py-1 rounded-[6px] border border-border bg-background hover:bg-accent items-center justify-center shrink-0"
            : "min-h-8 py-1 px-2.5 rounded-[6px] border border-border bg-background hover:bg-accent flex-row items-center justify-center gap-1.5 shrink-0"
        }
        onPress={() => setOpen(true)}
      >
        <ActionIcon name="help" tone="muted" size={13} />
        <If when={!props.compact}>
          <View class="flex-row items-baseline gap-1.5">
            <Text class="text-[12px] text-foreground whitespace-nowrap">
              {t("investments.guide.button")}
            </Text>
            <If when={showShortcutHints()}>
              <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                {GUIDE_SHORTCUT_HINT}
              </Text>
            </If>
          </View>
        </If>
      </Button>
      <InvestmentGuideModal tab={props.tab} open={isOpen} onClose={() => setOpen(false)} />
    </>
  );
}
