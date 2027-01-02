import { cleanup, locale, Scroll, signal, Text, View } from "nsh";
import { Button } from "nsh/base";
import { LedgerPension } from "../../api";
import { ActionIcon } from "../../components";
import { t } from "nsh/i18n";
import { reportAppError } from "../../state/desktop";
import { isFeatureClosed } from "../../state/featureToggles";
import { subscribeLedgerChanged } from "../../state/referenceStore";
import { isPhoneTier } from "../../state/responsive";
import { navigate } from "../../state/router";
import { bindViewShortcuts, GUIDE_SHORTCUT } from "../../state/shortcuts";
import type { PensionEstimate, PensionProfile, PensionProfileSnapshot } from "../../types";
import { findCityAvgWage } from "./cityAvgWages";
import {
  hasPensionAlerts,
  PensionAlertsStrip,
  PensionMethodologyModal,
} from "./PensionAlertsStrip";
import { PensionResultVisuals } from "./PensionResultVisuals";
import { hasUnfinishedConfig, profileToInput } from "./pensionHelpers";

export function PensionView() {
  const savedProfile = signal<PensionProfile | null>(null);
  const estimate = signal<PensionEstimate | null>(null);
  const loading = signal(false);
  const loadError = signal<string | null>(null);
  const hasUnfinished = signal(false);
  const methodologyOpen = signal(false);

  const load = async () => {
    loading.set(true);
    loadError.set(null);
    try {
      const snapshot = (await LedgerPension.getPensionProfile()) as PensionProfileSnapshot;
      savedProfile.set(snapshot.profile);
      hasUnfinished.set(snapshot.profile === null && hasUnfinishedConfig());
      if (snapshot.profile === null) {
        estimate.set(null);
        return;
      }
      const res = (await LedgerPension.estimatePension(
        profileToInput(snapshot.profile),
      )) as PensionEstimate;
      estimate.set(res);
    } catch (err) {
      loadError.set(reportAppError(err));
    } finally {
      loading.set(false);
    }
  };

  void load();

  const ledgerSub = subscribeLedgerChanged(
    () => {
      void load();
    },
    { scopes: ["pension", "currencies", "settings"] },
  );
  const unbindShortcuts = bindViewShortcuts({
    [GUIDE_SHORTCUT]: () => methodologyOpen.set(true),
  });
  cleanup(() => {
    ledgerSub.unsubscribe();
    unbindShortcuts();
  });

  const goToSetup = (step?: 1 | 2 | 3 | 4) => {
    navigate("pensionSetup", step ? { step: String(step) } : undefined);
  };

  const goToGoal = () => {
    if (isFeatureClosed("savingsGoals")) return;
    const est = estimate();
    const query: Record<string, string> = {
      create: "1",
      name: t("pension.result.suggestedGoalName"),
    };
    if (est?.reserve_gap_pv_cents && est.reserve_gap_pv_cents > 0) {
      query.targetCents = String(est.reserve_gap_pv_cents);
    }
    navigate("savingsGoals", query);
  };

  const cityLabel = () => {
    const profile = savedProfile();
    if (!profile) return null;
    const preset = findCityAvgWage(profile.city_code);
    if (!preset) return null;
    return locale().startsWith("en") ? preset.nameEn : preset.nameZh;
  };

  const categoryLabel = (category: PensionProfile["category"]) => {
    if (category === "female_55") return t("pension.overview.metaCategoryFemale55");
    if (category === "female_50") return t("pension.overview.metaCategoryFemale50");
    return t("pension.overview.metaCategoryMale");
  };

  const overviewMetaItems = () => {
    const profile = savedProfile();
    if (!profile) return [];
    const items: string[] = [];
    const city = cityLabel();
    if (city) items.push(city);
    items.push(categoryLabel(profile.category));
    items.push(
      profile.personal_savings_enabled
        ? t("pension.overview.metaSavingsEnabled")
        : t("pension.overview.metaBasicOnly"),
    );
    items.push(t("pension.overview.metaLifeExpectancy", { age: profile.life_expectancy_age }));
    return items;
  };

  return (
    <View testID="pension-view" class="flex-1 min-h-0 gap-3">
      <If when={loadError() !== null}>
        <View
          testID="pension-load-error"
          class="rounded-[8px] border border-warning/40 bg-warning/10 p-3 flex-row items-center justify-between gap-2"
        >
          <Text class="text-[12px] text-warning flex-1">{loadError()}</Text>
          <Button
            testID="pension-retry"
            class="h-7 px-3 rounded-[6px] border border-border bg-card items-center justify-center"
            onPress={() => {
              void load();
            }}
          >
            <Text class="text-[12px] text-foreground">{t("common.retry")}</Text>
          </Button>
        </View>
      </If>

      <If when={!loading() && loadError() === null && savedProfile() === null}>
        <View class="flex-1 min-h-0 items-center justify-center p-4">
          <View
            testID="pension-empty-guide"
            class="w-full max-w-[560px] rounded-[12px] border border-border bg-card p-6 gap-4 items-center"
          >
            <View class="gap-1 items-center">
              <Text class="text-[18px] font-semibold text-foreground text-center">
                {t("pension.empty.title")}
              </Text>
              <Text class="text-[13px] text-muted-foreground text-center">
                {t("pension.empty.subtitle")}
              </Text>
            </View>
            <View class="flex-row flex-wrap gap-2 justify-center">
              <View class="rounded-[6px] bg-muted px-2 py-1">
                <Text class="text-[11px] text-muted-foreground">
                  {t("pension.empty.capabilities.basicPension")}
                </Text>
              </View>
              <View class="rounded-[6px] bg-muted px-2 py-1">
                <Text class="text-[11px] text-muted-foreground">
                  {t("pension.empty.capabilities.personalSavings")}
                </Text>
              </View>
              <View class="rounded-[6px] bg-muted px-2 py-1">
                <Text class="text-[11px] text-muted-foreground">
                  {t("pension.empty.capabilities.coverageGap")}
                </Text>
              </View>
            </View>
            <View class="flex-row flex-wrap items-center justify-center gap-2">
              <Button
                testID={hasUnfinished() ? "pension-resume-setup" : "pension-start-setup"}
                class="h-9 px-4 rounded-[8px] bg-primary hover:bg-primary/90 flex-row items-center justify-center gap-1.5"
                onPress={() => goToSetup()}
              >
                <ActionIcon name="pencil" tone="onPrimary" size={13} />
                <Text class="text-[13px] font-medium text-primary-foreground">
                  {hasUnfinished()
                    ? t("pension.empty.resumeButton")
                    : t("pension.empty.startButton")}
                </Text>
              </Button>
              <Button
                testID="pension-empty-methodology-btn"
                class="h-9 px-4 rounded-[8px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5"
                onPress={() => methodologyOpen.set(true)}
              >
                <ActionIcon name="help" tone="muted" size={13} />
                <Text class="text-[13px] text-foreground">{t("pension.actions.howItWorks")}</Text>
              </Button>
            </View>
            <View class="gap-1 items-center">
              <Text class="text-[11px] text-muted-foreground text-center">
                {t("pension.disclaimer")}
              </Text>
              <Text class="text-[11px] text-muted-foreground text-center">
                {t("pension.netWorthIsolation")}
              </Text>
            </View>
          </View>
        </View>
      </If>

      <If when={savedProfile() !== null}>
        <Scroll testID="pension-overview-scroll" class="flex-1 min-h-0">
          <View testID="pension-overview" class="gap-3 pb-6">
            <View
              testID="pension-overview-header"
              class={
                isPhoneTier()
                  ? "flex-row items-center gap-2"
                  : "flex-row items-center justify-between gap-3"
              }
            >
              <If when={!isPhoneTier()}>
                <View
                  testID="pension-overview-meta"
                  class="flex-1 min-w-0 flex-row flex-wrap items-center content-center gap-x-2 gap-y-1"
                >
                  <Text class="text-[12px] text-muted-foreground">
                    {overviewMetaItems().join(" · ")}
                  </Text>
                  <View class="rounded-[5px] bg-muted px-2 py-0.5 shrink-0">
                    <Text class="text-[11px] text-muted-foreground whitespace-nowrap">
                      {t("pension.overview.metaIsolated")}
                    </Text>
                  </View>
                </View>
              </If>
              <View
                class={
                  isPhoneTier()
                    ? "flex-1 flex-row items-center gap-2"
                    : "shrink-0 flex-row items-center gap-2"
                }
              >
                <Button
                  testID="pension-methodology-btn"
                  class={
                    isPhoneTier()
                      ? "flex-1 h-9 px-3 rounded-[8px] border border-border bg-card active:bg-accent flex-row items-center justify-center gap-1.5"
                      : "h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5"
                  }
                  onPress={() => methodologyOpen.set(true)}
                >
                  <ActionIcon name="help" tone="muted" size={13} />
                  <Text class="text-[12px] text-foreground whitespace-nowrap">
                    {t("pension.actions.howItWorks")}
                  </Text>
                </Button>
                <Button
                  testID="pension-edit-config"
                  class={
                    isPhoneTier()
                      ? "flex-1 h-9 px-3.5 rounded-[8px] bg-primary active:bg-primary/90 flex-row items-center justify-center gap-1.5"
                      : "h-8 px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 flex-row items-center justify-center gap-1.5"
                  }
                  onPress={() => goToSetup()}
                >
                  <ActionIcon name="pencil" tone="onPrimary" size={13} />
                  <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                    {t("pension.actions.editConfig")}
                  </Text>
                </Button>
              </View>
            </View>

            <If when={estimate() !== null}>
              <View class="gap-3">
                <If when={hasPensionAlerts(estimate()!)}>
                  <PensionAlertsStrip
                    estimate={() => estimate()!}
                    showFixActions
                    onGoToStep={goToSetup}
                  />
                </If>
                <PensionResultVisuals
                  estimate={() => estimate()!}
                  profile={() => (savedProfile() ? profileToInput(savedProfile()!) : null)}
                  allowGoalAction={!isFeatureClosed("savingsGoals")}
                  allowStepShortcuts
                  onGoToStep={goToSetup}
                  onGoToSavingsGoal={goToGoal}
                />
              </View>
            </If>
          </View>
        </Scroll>
      </If>

      <PensionMethodologyModal
        open={methodologyOpen}
        onClose={() => methodologyOpen.set(false)}
        estimate={estimate}
      />
    </View>
  );
}
