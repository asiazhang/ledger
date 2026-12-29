import { cleanup, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { LedgerAccounts, LedgerDataLocation } from "../../api";
import type { DataLocationChangeOutcome, DataLocationInfo } from "../../types";
import { AppDialog, Field } from "../../components";
import { pickFolder, reportAppError } from "../../state/desktop";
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

  const auditResult = signal<string | null>(null);
  const auditError = signal<string | null>(null);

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
    auditError.set(null);
    auditResult.set(null);
    try {
      const res = await LedgerAccounts.auditBalanceCache();
      auditResult.set(JSON.stringify(res, null, 2));
    } catch (err) {
      auditError.set(reportAppError(err));
    }
  };

  return (
    <View testID="settings-data-tab" class="gap-3">
      <View class="flex-row flex-wrap items-center gap-1 border-b border-border pb-2">
        <Each of={SUB_TABS} key={(k) => k}>
          {(k, idx) => {
            const selected = () => subTab() === k();
            const hint = () => tabShortcutHint(2, idx());
            return (
              <Button
                testID={`settings-data-subtab-${k()}`}
                class={`h-7 px-2.5 rounded-[6px] border flex-row items-center justify-center gap-1.5 ${
                  selected()
                    ? "border-primary/50 bg-primary/15"
                    : "border-transparent hover:bg-accent/60"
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
              </Button>
            );
          }}
        </Each>
      </View>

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
        <View class="rounded-[12px] border border-border bg-card p-4 gap-3">
          <Text class="text-[14px] font-semibold text-foreground">
            {t("settings.data.tabs.repair")}
          </Text>
          <Button
            testID="settings-audit-balance-btn"
            class="h-8 px-3 rounded-[8px] bg-primary self-start items-center justify-center"
            onPress={() => {
              void runBalanceAudit();
            }}
          >
            <Text class="text-[12px] text-primary-foreground">{t("settings.repair.audit")}</Text>
          </Button>
          <If when={auditError() !== null}>
            <Text class="text-[12px] text-destructive">{auditError()}</Text>
          </If>
          <If when={auditResult() !== null}>
            <View class="rounded-[8px] bg-background/60 border border-border p-2.5">
              <Text class="text-[11px] text-foreground">{auditResult()}</Text>
            </View>
          </If>
        </View>
      </If>
    </View>
  );
}
