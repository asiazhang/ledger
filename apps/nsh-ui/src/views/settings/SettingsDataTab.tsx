import { cleanup, signal, Text, View } from "nsh";
import { Button, Input, Tab, Tabs } from "nsh/base";
import { LedgerAccounts, LedgerDataLocation } from "../../api";
import type { BalanceCacheAudit, DataLocationChangeOutcome, DataLocationInfo } from "../../types";
import { AppDialog, Field } from "../../components";
import { formatAmount } from "../../money";
import { pickFolder, reportAppError } from "../../state/desktop";
import { accountById, baseCurrency, currencyByCode } from "../../state/referenceStore";
import { showShortcutHints } from "../../state/responsive";
import { currentRoute } from "../../state/router";
import { onTabShortcut, tabShortcutHint } from "../../state/shortcuts";
import { vt as t } from "../viewText";
import { SettingsBackupTab } from "./SettingsBackupTab";
import { SettingsEncryptionTab } from "./SettingsEncryptionTab";
import { SettingsSyncTab } from "./SettingsSyncTab";

type DataSubTab = "backup" | "location" | "encryption" | "sync" | "repair";

const SUB_TABS: DataSubTab[] = ["backup", "location", "encryption", "sync", "repair"];

export function SettingsDataTab() {
  const subTab = signal<DataSubTab>("backup");

  const offTabShortcut = onTabShortcut(2, (index) => {
    if (currentRoute().name !== "settings") return;
    const target = SUB_TABS[index];
    if (target) subTab.set(target);
  });
  cleanup(() => {
    offTabShortcut();
  });

  const locationInfo = signal<DataLocationInfo | null>(null);
  const locationTarget = signal("");
  const locationMsg = signal<string | null>(null);
  const locationMsgTone = signal<"success" | "info">("success");
  const locationErr = signal<string | null>(null);
  const locationSubmitting = signal(false);
  const adoptConfirmOpen = signal(false);
  let pendingAdopt: (() => Promise<DataLocationChangeOutcome>) | null = null;

  const auditResult = signal<BalanceCacheAudit | null>(null);
  const auditError = signal<string | null>(null);
  const auditRunning = signal(false);

  const loadLocation = async () => {
    try {
      const info = (await LedgerDataLocation.getDataLocationInfo()) as DataLocationInfo;
      locationInfo.set(info);
    } catch (err) {
      locationErr.set(reportAppError(err));
    }
  };

  void loadLocation();

  const applyLocationOutcome = async (outcome: DataLocationChangeOutcome) => {
    if (outcome.committed) {
      locationMsgTone.set("success");
      locationMsg.set(t("settings.data.location.committed"));
    }
    await loadLocation();
  };

  const submitLocationWithChoice = async (
    submit: (adoptExisting: boolean) => Promise<DataLocationChangeOutcome>,
  ) => {
    if (locationSubmitting()) return;
    locationErr.set(null);
    locationMsg.set(null);
    locationSubmitting.set(true);
    try {
      const outcome = await submit(false);
      if (outcome.requires_choice) {
        pendingAdopt = () => submit(true);
        adoptConfirmOpen.set(true);
        return;
      }
      await applyLocationOutcome(outcome);
    } catch (err) {
      locationErr.set(reportAppError(err));
    } finally {
      locationSubmitting.set(false);
    }
  };

  const confirmAdoptLocation = async () => {
    const submit = pendingAdopt;
    pendingAdopt = null;
    adoptConfirmOpen.set(false);
    if (!submit) return;
    locationErr.set(null);
    locationMsg.set(null);
    locationSubmitting.set(true);
    try {
      await applyLocationOutcome(await submit());
    } catch (err) {
      locationErr.set(reportAppError(err));
    } finally {
      locationSubmitting.set(false);
    }
  };

  const cancelAdoptLocation = () => {
    pendingAdopt = null;
    adoptConfirmOpen.set(false);
    locationMsgTone.set("info");
    locationMsg.set(t("settings.data.location.cancelled"));
  };

  const runBalanceAudit = async () => {
    if (auditRunning()) return;
    auditRunning.set(true);
    auditError.set(null);
    auditResult.set(null);
    try {
      const res = (await LedgerAccounts.auditBalanceCache()) as BalanceCacheAudit;
      auditResult.set(res);
    } catch (err) {
      auditError.set(reportAppError(err));
    } finally {
      auditRunning.set(false);
    }
  };

  const formatAuditCents = (accountId: string, cents: number | null) => {
    if (cents === null) return t("settings.data.balanceCache.report.missing");
    const acc = accountById(accountId);
    const cur = currencyByCode(acc?.currency_code ?? baseCurrency());
    return formatAmount(cents, cur);
  };

  return (
    <View testID="settings-data-tab" class="gap-3">
      <Tabs
        orientation="horizontal"
        accessibilityLabel={t("settings.tabs.data")}
        class="flex-row flex-wrap items-center gap-1 border-b border-border"
        indicatorClass="bottom-0 h-[2px] rounded-full bg-primary"
      >
        <Each of={SUB_TABS} key={(k) => k}>
          {(k, idx) => {
            const selected = () => subTab() === k();
            const hint = () => tabShortcutHint(2, idx());
            return (
              <Tab
                testID={`settings-data-subtab-${k()}`}
                selected={selected()}
                class={`h-8 px-2.5 rounded-t-[6px] flex-row items-center justify-center gap-1.5 ${
                  selected() ? "" : "hover:bg-accent/60"
                }`}
                onPress={() => subTab.set(k())}
              >
                <Text
                  class={`text-[12px] ${
                    selected() ? "font-semibold text-primary" : "text-muted-foreground"
                  }`}
                >
                  {t(`settings.data.tabs.${k()}`)}
                </Text>
                <If when={showShortcutHints() && hint() !== null}>
                  <Text
                    class={`text-[10px] whitespace-nowrap ${
                      selected() ? "text-primary/75" : "text-muted-foreground/70"
                    }`}
                  >
                    {hint()}
                  </Text>
                </If>
              </Tab>
            );
          }}
        </Each>
      </Tabs>

      <If when={subTab() === "backup"}>
        <SettingsBackupTab />
      </If>

      <If when={subTab() === "location"}>
        <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
          <Text class="text-[14px] font-semibold text-foreground">
            {t("settings.data.location.title")}
          </Text>
          <Text class="text-[12px] leading-[1.5] text-muted-foreground">
            {t("settings.data.location.hint")}
          </Text>
          <If when={Boolean(locationInfo()?.fallback_reason)}>
            <View
              testID="settings-location-fallback"
              class="rounded-[8px] border border-destructive/40 bg-destructive/10 p-3 gap-1"
            >
              <Text class="text-[12px] font-semibold text-destructive">
                {t("settings.data.location.fallbackTitle")}
              </Text>
              <Text class="text-[12px] text-destructive">
                {t("settings.data.location.fallbackBody", {
                  reason: locationInfo()?.fallback_reason ?? "",
                })}
              </Text>
            </View>
          </If>
          <If when={Boolean(locationInfo()?.pending_restart && locationInfo()?.configured_dir)}>
            <View
              testID="settings-location-pending"
              class="rounded-[8px] border border-primary/40 bg-primary/10 p-3 gap-1"
            >
              <Text class="text-[12px] font-semibold text-primary">
                {t("settings.data.location.pendingTitle")}
              </Text>
              <Text class="text-[12px] text-foreground">
                {t("settings.data.location.pendingBody", {
                  dir: locationInfo()?.configured_dir ?? "",
                })}
              </Text>
            </View>
          </If>
          <If when={locationErr() !== null}>
            <Text testID="settings-location-error" class="text-[12px] text-destructive">
              {locationErr()}
            </Text>
          </If>
          <If when={locationMsg() !== null}>
            <Text
              testID="settings-location-message"
              class={`text-[12px] ${
                locationMsgTone() === "success" ? "text-success" : "text-muted-foreground"
              }`}
            >
              {locationMsg()}
            </Text>
          </If>
          <Text testID="settings-location-active-dir" class="text-[12px] text-muted-foreground">
            {`${t("settings.data.location.activeLabel")}${locationInfo()?.active_dir ?? "—"}`}
          </Text>
          <View class="flex-row items-end gap-2">
            <View class="flex-1">
              <Field label={t("settings.data.location.title")}>
                <Input
                  testID="settings-location-target-input"
                  value={locationTarget()}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    locationTarget.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
            <Button
              testID="settings-location-browse-btn"
              class="h-8 px-3 rounded-[8px] border border-border bg-card items-center justify-center"
              onPress={() => {
                void (async () => {
                  const picked = await pickFolder(t("settings.data.location.pickTitle"));
                  if (picked) locationTarget.set(picked);
                })();
              }}
            >
              <Text class="text-[12px] text-foreground">{t("common.browse")}</Text>
            </Button>
          </View>
          <View class="flex-row gap-2">
            <Button
              testID="settings-location-apply-btn"
              disabled={locationSubmitting() || !locationTarget().trim()}
              class="h-8 px-3 rounded-[8px] bg-primary disabled:opacity-45 items-center justify-center"
              onPress={() => {
                const target = locationTarget().trim();
                if (!target) return;
                void submitLocationWithChoice(
                  (adoptExisting) =>
                    LedgerDataLocation.submitDataLocationChange(
                      target,
                      adoptExisting,
                    ) as Promise<DataLocationChangeOutcome>,
                );
              }}
            >
              <Text class="text-[12px] text-primary-foreground">
                {t("settings.dataLocation.apply")}
              </Text>
            </Button>
            <Button
              testID="settings-location-restore-btn"
              disabled={locationSubmitting() || !locationInfo()?.configured_dir}
              class="h-8 px-3 rounded-[8px] border border-border bg-card disabled:opacity-45 items-center justify-center"
              onPress={() => {
                void submitLocationWithChoice(
                  (adoptExisting) =>
                    LedgerDataLocation.restoreDefaultDataLocation(
                      adoptExisting,
                    ) as Promise<DataLocationChangeOutcome>,
                );
              }}
            >
              <Text class="text-[12px] text-foreground">
                {t("settings.data.location.restoreDefault")}
              </Text>
            </Button>
          </View>
        </View>

        <AppDialog
          name="settings-location-adopt"
          testID="settings-location-adopt-modal"
          open={() => adoptConfirmOpen()}
          onOpenChange={(next) => {
            if (!next && adoptConfirmOpen() && !locationSubmitting()) {
              cancelAdoptLocation();
            }
          }}
          closeOnEscape={!locationSubmitting()}
        >
          <View class="w-[440px] rounded-[12px] border border-border bg-card p-5 gap-3.5 shadow-2xl">
            <Text class="text-[16px] font-semibold text-card-foreground">
              {t("settings.data.location.adoptTitle")}
            </Text>
            <Text class="text-[13px] text-foreground">{t("settings.data.location.adoptLead")}</Text>
            <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-3">
              <Text class="text-[12px] font-medium text-warning">
                {t("settings.data.location.adoptStrong")}
              </Text>
            </View>
            <Text class="text-[12px] leading-[1.5] text-muted-foreground">
              {t("settings.data.location.adoptDetail")}
            </Text>
            <View class="flex-row justify-end gap-2">
              <Button
                testID="settings-location-adopt-cancel"
                disabled={locationSubmitting()}
                class="h-8 px-3 rounded-[8px] border border-border bg-secondary items-center justify-center"
                onPress={cancelAdoptLocation}
              >
                <Text class="text-[13px] text-secondary-foreground">
                  {t("settings.data.location.adoptCancel")}
                </Text>
              </Button>
              <Button
                testID="settings-location-adopt-confirm"
                disabled={locationSubmitting()}
                class="h-8 px-3 rounded-[8px] bg-warning items-center justify-center disabled:opacity-45"
                onPress={() => {
                  void confirmAdoptLocation();
                }}
              >
                <Text class="text-[13px] font-medium text-foreground">
                  {t("settings.data.location.adoptOk")}
                </Text>
              </Button>
            </View>
          </View>
        </AppDialog>
      </If>

      <If when={subTab() === "encryption"}>
        <SettingsEncryptionTab />
      </If>

      <If when={subTab() === "sync"}>
        <SettingsSyncTab />
      </If>

      <If when={subTab() === "repair"}>
        <View
          testID="settings-repair-tab"
          class="rounded-[12px] border border-border bg-card p-4 gap-3"
        >
          <View class="gap-1">
            <Text class="text-[14px] font-semibold text-foreground">
              {t("settings.data.balanceCache.title")}
            </Text>
            <Text class="text-[12px] leading-[1.5] text-muted-foreground">
              {t("settings.data.balanceCache.hint")}
            </Text>
          </View>
          <Button
            testID="settings-audit-balance-btn"
            disabled={auditRunning()}
            class="h-8 px-3.5 rounded-[8px] bg-primary hover:bg-primary/90 disabled:opacity-50 self-start items-center justify-center"
            onPress={() => {
              void runBalanceAudit();
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">
              {t("settings.data.balanceCache.repair")}
            </Text>
          </Button>
          <If when={auditError() !== null}>
            <Text testID="settings-audit-error" class="text-[12px] text-destructive">
              {auditError()}
            </Text>
          </If>
          <If when={auditResult() !== null}>
            <View testID="settings-audit-report" class="gap-3">
              <If
                when={(auditResult()?.drifts.length ?? 0) === 0}
                else={
                  <View class="gap-3">
                    <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-3 gap-1">
                      <Text class="text-[12px] font-semibold text-warning">
                        {t("settings.data.balanceCache.report.doneTitle", {
                          n: auditResult()?.drifts.length ?? 0,
                        })}
                      </Text>
                      <Text class="text-[12px] text-foreground">
                        {t("settings.data.balanceCache.report.doneBody")}
                      </Text>
                    </View>
                    <View
                      testID="settings-audit-drift-table"
                      class="rounded-[8px] border border-border overflow-hidden"
                    >
                      <View class="flex-row items-center bg-muted/60 px-3 py-2 border-b border-border gap-2">
                        <Text class="flex-1 text-[11px] font-medium text-muted-foreground">
                          {t("settings.data.balanceCache.columns.account")}
                        </Text>
                        <Text class="w-[140px] text-right text-[11px] font-medium text-muted-foreground">
                          {t("settings.data.balanceCache.columns.cached")}
                        </Text>
                        <Text class="w-[140px] text-right text-[11px] font-medium text-muted-foreground">
                          {t("settings.data.balanceCache.columns.actual")}
                        </Text>
                      </View>
                      <Each of={auditResult()?.drifts ?? []} key={(d) => d.account_id}>
                        {(d) => (
                          <View class="flex-row items-center px-3 py-2 border-b border-border/60 gap-2">
                            <Text class="flex-1 text-[12px] text-foreground">
                              {d().account_name}
                            </Text>
                            <Text class="w-[140px] text-right text-[12px] tabular-nums text-muted-foreground">
                              {formatAuditCents(d().account_id, d().cached_cents)}
                            </Text>
                            <Text class="w-[140px] text-right text-[12px] tabular-nums font-medium text-foreground">
                              {formatAuditCents(d().account_id, d().actual_cents)}
                            </Text>
                          </View>
                        )}
                      </Each>
                    </View>
                  </View>
                }
              >
                <View class="rounded-[8px] border border-success/40 bg-success/10 p-3 gap-1">
                  <Text class="text-[12px] font-semibold text-success">
                    {t("settings.data.balanceCache.report.noopTitle")}
                  </Text>
                  <Text class="text-[12px] text-foreground">
                    {t("settings.data.balanceCache.report.noopBody", {
                      n: auditResult()?.accounts_checked ?? 0,
                    })}
                  </Text>
                </View>
              </If>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
