import { effect, Scroll, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import { FileDialog, isAvailable as isDesktopAvailable } from "nsh/desktop";
import { AppDialog } from "../../components/AppDialog";
import { modalCardClass, modalCardStyle } from "../../state/responsive";
import type { AgentProvider, ProviderStatus } from "../../types";
import { vt as t } from "../viewText";
import {
  externalAccessEnabled,
  orderedProviderStatuses,
  probeAllProviders,
  probingProviders,
  providerOverrides,
  saveProviderOverride,
  toggleExternalAccess,
} from "./agentStore";
import { AiPromptView } from "./AiPromptView";
import { providerDisplayName } from "./aiTypes";

function statusBadgeClass(status: ProviderStatus["availability"]): string {
  if (status === "available") return "bg-success/15 text-success";
  if (status === "not_logged_in") return "bg-warning/15 text-warning";
  return "bg-destructive/15 text-destructive";
}

function ProviderConfigRow(props: { status: () => ProviderStatus }) {
  const provider = () => props.status().provider;
  const draft = signal(providerOverrides()[props.status().provider] ?? "");
  const saving = signal(false);

  effect(() => {
    const saved = providerOverrides()[provider()] ?? "";
    queueMicrotask(() => {
      if (!saving()) draft.set(saved);
    });
  });

  const handleBrowse = async () => {
    if (!isDesktopAvailable) return;
    try {
      const picked = await FileDialog.openFile({
        title: `${providerDisplayName(provider())} CLI`,
        directory: null,
      });
      if (picked) draft.set(picked);
    } catch {}
  };

  const handleSave = async () => {
    saving.set(true);
    const val = draft().trim();
    await saveProviderOverride(provider(), val.length > 0 ? val : null);
    saving.set(false);
  };

  const handleClear = async () => {
    saving.set(true);
    draft.set("");
    await saveProviderOverride(provider(), null);
    saving.set(false);
  };

  const guidanceText = () => {
    const st = props.status();
    if (st.availability === "missing") {
      return st.detail || t(`ai.externalAccess.installGuide.${st.provider}`);
    }
    if (st.availability === "not_logged_in") {
      return st.auth_hint || t(`ai.externalAccess.loginGuide.${st.provider}`);
    }
    return null;
  };

  return (
    <View
      testID={`ai-provider-row-${provider()}`}
      class="rounded-[10px] border border-border bg-background/60 p-3 gap-2"
    >
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="flex-row items-center gap-2">
          <Text class="text-[13px] font-semibold text-foreground">
            {providerDisplayName(provider())}
          </Text>
          <View
            testID={`ai-provider-status-${provider()}`}
            class={`rounded-[5px] px-2 py-0.5 ${statusBadgeClass(props.status().availability)}`}
          >
            <Text class="text-[11px]">
              {t(`ai.workbench.providerStatus.${props.status().availability}`)}
            </Text>
          </View>
          <If when={props.status().source !== null}>
            <View class="rounded-[5px] border border-border bg-card px-1.5 py-0.5">
              <Text class="text-[11px] text-muted-foreground">
                {t(`ai.workbench.providerSource.${props.status().source ?? "path"}`)}
              </Text>
            </View>
          </If>
        </View>
        <If when={props.status().version !== null}>
          <Text class="text-[11px] text-muted-foreground tabular-nums">
            {t("ai.externalAccess.versionLabel", { version: props.status().version ?? "" })}
          </Text>
        </If>
      </View>

      <Text class="text-[11px] text-muted-foreground">
        {props.status().executable_path
          ? t("ai.externalAccess.detectedPath", { path: props.status().executable_path ?? "" })
          : t("ai.externalAccess.noPath")}
      </Text>

      <If when={guidanceText() !== null}>
        <View
          testID={`ai-provider-guide-${provider()}`}
          class="rounded-[6px] border border-warning/40 bg-warning/10 px-2.5 py-1.5"
        >
          <Text class="text-[11px] text-warning">{guidanceText()}</Text>
        </View>
      </If>

      <View class="flex-row items-center gap-2">
        <View class="flex-1 min-w-0">
          <Input
            testID={`ai-provider-path-${provider()}`}
            value={draft()}
            placeholder={t("ai.externalAccess.customPathPlaceholder")}
            class="h-8 rounded-[6px] border border-input bg-card px-2.5 text-[12px] text-foreground"
            onChange={(e: { value?: string; text?: string }) => {
              draft.set(String(e.value ?? e.text ?? ""));
            }}
          />
        </View>
        <If when={isDesktopAvailable}>
          <Button
            testID={`ai-provider-browse-${provider()}`}
            class="h-8 px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center"
            onPress={() => {
              void handleBrowse();
            }}
          >
            <Text class="text-[12px] text-foreground">{t("ai.externalAccess.browse")}</Text>
          </Button>
        </If>
        <Button
          testID={`ai-provider-save-${provider()}`}
          disabled={saving()}
          class="h-8 px-3 rounded-[6px] bg-primary items-center justify-center disabled:opacity-45"
          onPress={() => {
            void handleSave();
          }}
        >
          <Text class="text-[12px] text-primary-foreground">{t("ai.externalAccess.save")}</Text>
        </Button>
        <Button
          testID={`ai-provider-clear-${provider()}`}
          disabled={saving()}
          class="h-8 px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center disabled:opacity-45"
          onPress={() => {
            void handleClear();
          }}
        >
          <Text class="text-[12px] text-muted-foreground">{t("ai.externalAccess.clear")}</Text>
        </Button>
      </View>
    </View>
  );
}

export function ExternalAccessModal(props: {
  open: () => boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const toggling = signal(false);

  const handleToggle = async (checked: boolean) => {
    if (toggling()) return;
    toggling.set(true);
    await toggleExternalAccess(checked);
    toggling.set(false);
  };

  return (
    <AppDialog
      name="ai-external-access"
      testID="ai-external-access-modal"
      open={props.open}
      onOpenChange={props.onOpenChange}
    >
      <View
        class={`${modalCardClass("w-[760px]")} max-h-[85%] p-5 gap-4`}
        style={modalCardStyle(760)}
      >
        <View class="flex-row items-center justify-between gap-2">
          <Text class="text-[16px] font-semibold text-card-foreground">
            {t("ai.externalAccess.title")}
          </Text>
          <Button
            testID="ai-external-access-close"
            class="h-7 px-2.5 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent"
            onPress={() => props.onOpenChange(false)}
          >
            <Text class="text-[12px] text-secondary-foreground">{t("common.close")}</Text>
          </Button>
        </View>

        <Scroll class="flex-1 min-h-0">
          <View class="gap-3 pb-2">
            <View class="rounded-[12px] border border-border bg-background/60 p-3.5 flex-row items-center justify-between gap-3">
              <View class="flex-1 min-w-0 gap-0.5">
                <Text class="text-[13px] font-semibold text-foreground">
                  {t("ai.externalAccess.toggleLabel")}
                </Text>
                <Text class="text-[12px] text-muted-foreground">
                  {t("ai.externalAccess.toggleDescription")}
                </Text>
              </View>
              <Button
                testID="external-access-toggle"
                accessibilityLabel={t("ai.externalAccess.toggleLabel")}
                selected={externalAccessEnabled()}
                disabled={toggling()}
                class={`h-6 w-11 rounded-full p-0.5 flex-row items-center ${
                  externalAccessEnabled() ? "bg-primary justify-end" : "bg-muted justify-start"
                }`}
                onPress={() => {
                  void handleToggle(!externalAccessEnabled());
                }}
              >
                <View class="h-5 w-5 rounded-full bg-card shadow-sm" />
              </Button>
            </View>

            <AiPromptView externalAccessEnabled={() => externalAccessEnabled()} />

            <View
              testID="ai-provider-settings-card"
              class="rounded-[12px] border border-border bg-card p-4 gap-3"
            >
              <View class="flex-row items-center justify-between gap-2">
                <View class="gap-0.5 flex-1">
                  <Text class="text-[14px] font-semibold text-foreground">
                    {t("ai.externalAccess.providerSettingsTitle")}
                  </Text>
                  <Text class="text-[12px] text-muted-foreground">
                    {t("ai.externalAccess.providerSettingsHint")}
                  </Text>
                </View>
                <Button
                  testID="ai-reprobe-providers-btn"
                  disabled={probingProviders()}
                  class="h-8 px-3 rounded-[8px] border border-border bg-card hover:bg-accent items-center justify-center disabled:opacity-45"
                  onPress={() => {
                    void probeAllProviders();
                  }}
                >
                  <Text class="text-[12px] text-foreground">{t("ai.externalAccess.reprobe")}</Text>
                </Button>
              </View>

              <View class="gap-2">
                <Each of={orderedProviderStatuses()} key={(item) => item.provider as AgentProvider}>
                  {(status) => <ProviderConfigRow status={status} />}
                </Each>
              </View>
            </View>
          </View>
        </Scroll>
      </View>
    </AppDialog>
  );
}
