import { Scroll, Text, View, windowSize } from "nsh";
import { Button } from "nsh/base";
import { t } from "nsh/i18n";
import { ActionIcon, AppDialog, ModalCard, NavIcon } from "../components";
import { closedFeatures } from "../state/featureToggles";
import { isPhoneTier } from "../state/responsive";
import { viewLabel, type RouteName } from "../state/router";
import {
  GUIDE_SHORTCUT_HINT,
  PRIVACY_TOGGLE_ALT_SHORTCUT,
  PRIVACY_TOGGLE_SHORTCUT,
  SEARCH_SHORTCUT,
  SHORTCUTS_HELP_SHORTCUT,
  SIDEBAR_TOGGLE_SHORTCUT,
  TEXT_SCALE_DECREASE_SHORTCUT,
  TEXT_SCALE_INCREASE_SHORTCUT,
  TEXT_SCALE_RESET_SHORTCUT,
  closeShortcutsHelp,
  deriveViewShortcuts,
  shortcutHintForKey,
  shortcutLabel,
  shortcutsHelpOpen,
} from "../state/shortcuts";
import { sidebarGroupOrders } from "../state/sidebarOrder";

function KeyCap(props: { label: () => string }) {
  return (
    <View class="min-w-[20px] px-1.5 py-[2px] rounded-[5px] border border-border border-b-2 bg-card items-center justify-center shrink-0">
      <Text class="text-[11px] font-medium text-foreground leading-[14px] whitespace-nowrap">
        {props.label()}
      </Text>
    </View>
  );
}

function ShortcutRow(props: { label: () => string; keys: () => string[]; icon?: () => RouteName }) {
  return (
    <View class="flex-row items-center justify-between gap-2 py-[3px] min-h-[26px]">
      <View class="flex-row items-center gap-1.5 flex-1 min-w-0">
        <If when={Boolean(props.icon)}>
          <View class="w-4 h-4 items-center justify-center shrink-0">
            <NavIcon name={() => props.icon!()} tone={() => "muted"} size={13} />
          </View>
        </If>
        <Text class="text-[12px] text-foreground/90 flex-1 min-w-0">{props.label()}</Text>
      </View>
      <View class="flex-row items-center gap-1 shrink-0">
        <Each of={props.keys()} key={(_, idx) => String(idx)}>
          {(k) => <KeyCap label={k} />}
        </Each>
      </View>
    </View>
  );
}

function SectionCard(props: {
  title: () => string;
  testID?: string;
  class?: string;
  children: any;
}) {
  return (
    <View
      testID={props.testID}
      class={`rounded-[10px] border border-border/75 bg-background/55 px-3.5 py-2.5 gap-1.5 ${
        props.class ?? ""
      }`}
    >
      <Text class="text-[11px] font-semibold text-muted-foreground pb-1 border-b border-border/50">
        {props.title()}
      </Text>
      {props.children}
    </View>
  );
}

export function ShortcutsModal() {
  const globalRows = () => [
    {
      id: "help",
      label: t("common.shortcuts.items.help"),
      keys: [shortcutLabel(SHORTCUTS_HELP_SHORTCUT, "Ctrl+/")],
    },
    {
      id: "search",
      label: t("common.shortcuts.items.search"),
      keys: [shortcutLabel(SEARCH_SHORTCUT, "Ctrl+F")],
    },
    {
      id: "privacy",
      label: t("common.shortcuts.items.privacy"),
      keys: [
        shortcutLabel(PRIVACY_TOGGLE_SHORTCUT, "Ctrl+Shift+P"),
        shortcutLabel(PRIVACY_TOGGLE_ALT_SHORTCUT, "Ctrl+H"),
      ],
    },
    {
      id: "sidebar",
      label: t("common.shortcuts.items.sidebar"),
      keys: [shortcutLabel(SIDEBAR_TOGGLE_SHORTCUT, "Ctrl+B")],
    },
    {
      id: "text-inc",
      label: t("common.shortcuts.items.textScaleIncrease"),
      keys: [shortcutLabel(TEXT_SCALE_INCREASE_SHORTCUT, "Ctrl+=")],
    },
    {
      id: "text-dec",
      label: t("common.shortcuts.items.textScaleDecrease"),
      keys: [shortcutLabel(TEXT_SCALE_DECREASE_SHORTCUT, "Ctrl+-")],
    },
    {
      id: "text-reset",
      label: t("common.shortcuts.items.textScaleReset"),
      keys: [shortcutLabel(TEXT_SCALE_RESET_SHORTCUT, "Ctrl+Shift+0")],
    },
    {
      id: "escape",
      label: t("common.shortcuts.items.escape"),
      keys: [shortcutLabel("escape", "Esc")],
    },
  ];

  const navRows = () =>
    deriveViewShortcuts(sidebarGroupOrders(), closedFeatures())
      .filter((item): item is { name: string; key: string } => item.key !== null)
      .map((item) => ({
        name: item.name as RouteName,
        label: viewLabel(item.name as RouteName),
        hint: shortcutHintForKey(item.key),
      }));

  const viewRows = () => [
    {
      id: "tabs-l1",
      label: t("common.shortcuts.items.tabsLevel1"),
      keys: ["1–9"],
    },
    {
      id: "tabs-l2",
      label: t("common.shortcuts.items.tabsLevel2"),
      keys: [`${shortcutLabel("alt+1", "Alt+1")}–9`],
    },
    {
      id: "granularity",
      label: t("common.shortcuts.items.granularity"),
      keys: ["M", "Q", "Y"],
    },
    {
      id: "period",
      label: t("common.shortcuts.items.periodStep"),
      keys: [",", "."],
    },
    {
      id: "page",
      label: t("common.shortcuts.items.pagination"),
      keys: ["[", "]"],
    },
    {
      id: "guide",
      label: t("common.shortcuts.items.guide"),
      keys: [GUIDE_SHORTCUT_HINT],
    },
    {
      id: "submit",
      label: t("common.shortcuts.items.submitModal"),
      keys: [shortcutLabel("mod+enter", "Ctrl+Enter")],
    },
  ];

  const navColumns = () => {
    const rows = navRows();
    const colCount = 3;
    const perCol = Math.ceil(rows.length / colCount);
    return [rows.slice(0, perCol), rows.slice(perCol, perCol * 2), rows.slice(perCol * 2)];
  };

  return (
    <AppDialog
      name="shortcuts-help"
      testID="shortcuts-help-modal"
      open={() => shortcutsHelpOpen()}
      onOpenChange={(open) => {
        if (!open) closeShortcutsHelp();
      }}
      closeOnEscape
    >
      <ModalCard width={740} testID="shortcuts-help-card">
        <View class="px-5 py-3.5 border-b border-border/60 flex-row items-center justify-between gap-3">
          <View class="flex-row items-center gap-2 min-w-0">
            <View class="w-6 h-6 rounded-[6px] bg-primary/12 items-center justify-center shrink-0">
              <ActionIcon name="help" tone="primary" size={14} />
            </View>
            <Text class="text-[15px] font-semibold text-card-foreground">
              {t("common.shortcuts.title")}
            </Text>
            <KeyCap label={() => shortcutLabel(SHORTCUTS_HELP_SHORTCUT, "Ctrl+/")} />
          </View>
          <Button
            testID="shortcuts-help-close"
            accessibilityLabel={t("common.close")}
            class="w-7 h-7 rounded-[6px] items-center justify-center hover:bg-accent shrink-0"
            onPress={() => {
              closeShortcutsHelp();
            }}
          >
            <ActionIcon name="x" tone="muted" size={14} />
          </Button>
        </View>

        <Scroll
          class={isPhoneTier() ? "flex-1 min-h-0 px-4 py-3.5" : "px-5 py-4"}
          style={
            isPhoneTier()
              ? undefined
              : { maxHeight: Math.max(240, Math.min(560, windowSize().height - 170)) }
          }
        >
          <View class="gap-3">
            <View class="flex-row items-stretch gap-3">
              <SectionCard
                testID="shortcuts-section-global"
                title={() => t("common.shortcuts.sections.global")}
                class="flex-1 min-w-0"
              >
                <View>
                  <Each of={globalRows()} key={(row) => row.id}>
                    {(row) => <ShortcutRow label={() => row().label} keys={() => row().keys} />}
                  </Each>
                </View>
              </SectionCard>

              <SectionCard
                testID="shortcuts-section-view"
                title={() => t("common.shortcuts.sections.view")}
                class="flex-1 min-w-0"
              >
                <View>
                  <Each of={viewRows()} key={(row) => row.id}>
                    {(row) => <ShortcutRow label={() => row().label} keys={() => row().keys} />}
                  </Each>
                </View>
              </SectionCard>
            </View>

            <SectionCard
              testID="shortcuts-section-navigation"
              title={() => t("common.shortcuts.sections.navigation")}
            >
              <View class="flex-row items-start gap-5">
                <Each of={navColumns()} key={(_, idx) => String(idx)}>
                  {(col) => (
                    <View class="flex-1 min-w-0">
                      <Each of={col()} key={(row) => row.name}>
                        {(row) => (
                          <ShortcutRow
                            icon={() => row().name}
                            label={() => row().label}
                            keys={() => [row().hint]}
                          />
                        )}
                      </Each>
                    </View>
                  )}
                </Each>
              </View>
            </SectionCard>
          </View>
        </Scroll>

        <View class="px-5 py-2.5 border-t border-border/60 bg-muted/25 flex-row items-center justify-between gap-3">
          <Text class="text-[11px] leading-[15px] text-muted-foreground flex-1 min-w-0">
            {t("common.shortcuts.footnote")}
          </Text>
          <View class="flex-row items-center gap-1.5 shrink-0">
            <KeyCap label={() => shortcutLabel("escape", "Esc")} />
            <Text class="text-[11px] text-muted-foreground">{t("common.close")}</Text>
          </View>
        </View>
      </ModalCard>
    </AppDialog>
  );
}
