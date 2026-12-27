import { signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { LedgerAccounts, LedgerDataLocation } from "../../../api";
import { Field } from "../../components";
import { pickFolder, reportAppError } from "../../state/desktop";
import { vt as t } from "../viewText";
import { SettingsBackupTab } from "./SettingsBackupTab";
import { SettingsEncryptionTab } from "./SettingsEncryptionTab";
import { SettingsSyncTab } from "./SettingsSyncTab";

type DataSubTab = "backup" | "location" | "encryption" | "sync" | "repair";

interface DataLocationInfo {
  current_dir?: string;
  default_dir?: string;
  pending_dir?: string | null;
}

const SUB_TABS: DataSubTab[] = ["backup", "location", "encryption", "sync", "repair"];

export function SettingsDataTab() {
  const subTab = signal<DataSubTab>("backup");

  const locationInfo = signal<DataLocationInfo | null>(null);
  const locationTarget = signal("");
  const locationMsg = signal<string | null>(null);
  const locationErr = signal<string | null>(null);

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
          {(k) => (
            <Button
              testID={`settings-data-subtab-${k()}`}
              class={`h-7 px-2.5 rounded-[6px] ${
                subTab() === k() ? "bg-accent" : "hover:bg-accent/60"
              }`}
              onPress={() => subTab.set(k())}
            >
              <Text
                class={`text-[12px] ${
                  subTab() === k() ? "font-semibold text-foreground" : "text-muted-foreground"
                }`}
              >
                {t(`settings.data.tabs.${k()}`)}
              </Text>
            </Button>
          )}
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
          <If when={locationErr() !== null}>
            <Text class="text-[12px] text-destructive">{locationErr()}</Text>
          </If>
          <If when={locationMsg() !== null}>
            <Text class="text-[12px] text-success">{locationMsg()}</Text>
          </If>
          <Text class="text-[12px] text-muted-foreground">
            {locationInfo()?.current_dir ?? "—"}
          </Text>
          <View class="flex-row items-end gap-2">
            <View class="flex-1">
              <Field label={t("settings.data.location.title")}>
                <Input
                  value={locationTarget()}
                  class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground"
                  onChange={(e: { value?: string; text?: string }) => {
                    locationTarget.set(String(e.value ?? e.text ?? ""));
                  }}
                />
              </Field>
            </View>
            <Button
              class="h-8 px-3 rounded-[8px] border border-border bg-card"
              onPress={() => {
                void (async () => {
                  const picked = await pickFolder();
                  if (picked) locationTarget.set(picked);
                })();
              }}
            >
              <Text class="text-[12px] text-foreground">{t("common.browse")}</Text>
            </Button>
          </View>
          <View class="flex-row gap-2">
            <Button
              class="h-8 px-3 rounded-[8px] bg-primary"
              onPress={() => {
                void (async () => {
                  locationErr.set(null);
                  try {
                    await LedgerDataLocation.submitDataLocationChange(locationTarget(), false);
                    locationMsg.set(t("settings.dataLocation.msg.submitted"));
                    await loadLocation();
                  } catch (err) {
                    locationErr.set(reportAppError(err));
                  }
                })();
              }}
            >
              <Text class="text-[12px] text-primary-foreground">
                {t("settings.dataLocation.apply")}
              </Text>
            </Button>
            <Button
              class="h-8 px-3 rounded-[8px] border border-border bg-card"
              onPress={() => {
                void (async () => {
                  locationErr.set(null);
                  try {
                    await LedgerDataLocation.restoreDefaultDataLocation(false);
                    locationMsg.set(t("settings.dataLocation.msg.restored"));
                    await loadLocation();
                  } catch (err) {
                    locationErr.set(reportAppError(err));
                  }
                })();
              }}
            >
              <Text class="text-[12px] text-foreground">
                {t("settings.data.location.restoreDefault")}
              </Text>
            </Button>
          </View>
        </View>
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
            class="h-8 px-3 rounded-[8px] bg-primary self-start"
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
