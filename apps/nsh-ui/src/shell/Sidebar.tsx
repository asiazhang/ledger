import { Scroll, Text, View } from "nsh";
import { Button } from "nsh/base";
import { Menu } from "nsh/desktop";
import { currentLocale, t } from "../../i18n";
import { amountPrivacyEnabled } from "../../money";
import { isDarkColorScheme } from "../../theme";
import {
  sidebarCollapsed,
  toggleAmountPrivacy,
  toggleLocale,
  toggleSidebarCollapsed,
  toggleTheme,
} from "../state/appStore";
import { closedFeatures, isFeatureClosed } from "../state/featureToggles";
import { activeNavKey, currentRoute, navigate, viewLabel, type RouteName } from "../state/router";
import { deriveViewShortcuts, shortcutHintForKey } from "../state/shortcuts";
import {
  FIRST_VIEW,
  LAST_VIEW,
  PENULTIMATE_VIEW,
  applyMoveIntoMore,
  applySidebarSort,
  groupOfView,
  isSidebarMember,
  resetSidebarOrder,
  sidebarContainment,
  sidebarGroupOrders,
  sidebarGroups,
  sortMenuLabels,
  type ContainableViewName,
} from "../state/sidebarOrder";
import { BookSidebarEntry } from "./BookSidebarEntry";

const NAV_GLYPHS: Record<string, string> = {
  dashboard: "概",
  transactions: "账",
  search: "搜",
  accounts: "户",
  reports: "表",
  investments: "投",
  items: "物",
  budget: "预",
  ai: "AI",
  settings: "设",
  scheduled: "定",
  merchants: "商",
  policies: "保",
  physicalAssets: "实",
  savingsGoals: "攒",
  pension: "养",
  insurers: "险",
};

function openSortContextMenu(name: ContainableViewName, at?: { x: number; y: number }): void {
  const gid = groupOfView(name);
  if (!gid) return;
  const order = sidebarGroupOrders()[gid];
  const labels = sortMenuLabels(name, order);
  void Menu.popup(
    [
      {
        label: labels.up,
        disabled: labels.atTop,
        onSelect: () => {
          applySidebarSort(name, "up");
        },
      },
      {
        label: labels.down,
        disabled: labels.atBottom,
        onSelect: () => {
          applySidebarSort(name, "down");
        },
      },
      {
        label: labels.top,
        disabled: labels.atTop,
        onSelect: () => {
          applySidebarSort(name, "top");
        },
      },
      {
        label: labels.bottom,
        disabled: labels.atBottom,
        onSelect: () => {
          applySidebarSort(name, "bottom");
        },
      },
      { type: "separator" },
      {
        label: labels.intoMore,
        onSelect: () => {
          applyMoveIntoMore(name);
        },
      },
      { type: "separator" },
      {
        label: labels.reset,
        onSelect: () => {
          resetSidebarOrder();
        },
      },
    ],
    at,
  );
}

function NavRow(props: { name: RouteName; shortcutMap: () => Map<string, string | null> }) {
  const isActive = () => activeNavKey() === props.name;
  const key = () => props.shortcutMap().get(props.name) ?? null;

  return (
    <Button
      testID={`nav-item-${props.name}`}
      accessibilityLabel={viewLabel(props.name)}
      class={`w-full h-8 px-2.5 rounded-[8px] flex-row items-center justify-between gap-2 ${
        isActive() ? "bg-accent" : "hover:bg-accent/60"
      }`}
      onPress={() => {
        navigate(props.name);
      }}
      onContextMenu={(e) => {
        if (!isSidebarMember(props.name)) return;
        openSortContextMenu(props.name as ContainableViewName, e.pagePosition);
      }}
    >
      <View class="flex-row items-center gap-2 min-w-0 flex-1">
        <View
          class={`w-5 h-5 rounded-[5px] items-center justify-center shrink-0 ${
            isActive() ? "bg-primary/20" : "bg-secondary"
          }`}
        >
          <Text
            class={`text-[10px] font-semibold ${
              isActive() ? "text-primary" : "text-muted-foreground"
            }`}
          >
            {NAV_GLYPHS[props.name] ?? "·"}
          </Text>
        </View>
        <Text
          class={`text-[13px] truncate ${
            isActive() ? "font-semibold text-foreground" : "text-secondary-foreground"
          }`}
        >
          {viewLabel(props.name)}
        </Text>
      </View>
      <If when={key() !== null}>
        <Text class="text-[11px] text-muted-foreground/70 shrink-0">
          {shortcutHintForKey(key() ?? "")}
        </Text>
      </If>
    </Button>
  );
}

export function Sidebar() {
  const widthClass = () => (currentLocale() === "en-US" ? "w-[224px]" : "w-[196px]");
  const shortcutMap = () => {
    const list = deriveViewShortcuts(sidebarGroupOrders(), closedFeatures());
    const map = new Map<string, string | null>();
    for (const item of list) map.set(item.name, item.key);
    return map;
  };

  return (
    <If when={!sidebarCollapsed()}>
      <View
        testID="desktop-sidebar"
        class={`${widthClass()} shrink-0 h-full bg-card border-r border-border flex-col`}
      >
        <View class="px-3 pt-3 pb-2 flex-row items-center justify-between gap-1.5 border-b border-border/60">
          <View class="flex-row items-center gap-2 min-w-0 flex-1">
            <View class="w-2.5 h-2.5 rounded-full bg-primary shrink-0" />
            <Text class="text-[15px] font-semibold text-card-foreground truncate">
              {t("common.app.name")}
            </Text>
          </View>
          <View class="flex-row items-center gap-1 shrink-0">
            <Button
              testID="privacy-toggle-btn"
              accessibilityLabel={
                amountPrivacyEnabled()
                  ? t("common.amountPrivacy.show")
                  : t("common.amountPrivacy.hide")
              }
              class={`w-7 h-7 rounded-[6px] items-center justify-center ${
                amountPrivacyEnabled() ? "bg-primary/15" : "hover:bg-accent"
              }`}
              onPress={() => {
                toggleAmountPrivacy();
              }}
            >
              <Text
                class={`text-[11px] font-semibold ${
                  amountPrivacyEnabled() ? "text-primary" : "text-muted-foreground"
                }`}
              >
                {amountPrivacyEnabled() ? "隐" : "显"}
              </Text>
            </Button>
            <Button
              testID="sidebar-collapse-btn"
              accessibilityLabel="collapse"
              class="w-7 h-7 rounded-[6px] items-center justify-center hover:bg-accent"
              onPress={() => {
                toggleSidebarCollapsed();
              }}
            >
              <Text class="text-[12px] text-muted-foreground">‹</Text>
            </Button>
          </View>
        </View>

        <Scroll class="flex-1 min-h-0 px-2 py-2.5">
          <View class="gap-3">
            <View class="gap-0.5">
              <NavRow name={FIRST_VIEW} shortcutMap={shortcutMap} />
            </View>

            <Each of={sidebarGroups()} key={(g) => g.id}>
              {(group) => {
                const visibleContainment = () =>
                  sidebarContainment()[group().id].filter((name) => !isFeatureClosed(name));
                const visibleViews = () => group().views.filter((name) => !isFeatureClosed(name));
                const moreRoute = () => `${group().id}-more` as RouteName;

                return (
                  <View class="gap-1">
                    <View class="px-2 flex-row items-center justify-between gap-1">
                      <Text class="text-[11px] font-medium text-muted-foreground">
                        {t(`common.sidebarGroup.${group().id}`)}
                      </Text>
                      <If when={visibleContainment().length > 0}>
                        <Button
                          testID={`group-more-${group().id}`}
                          class={`px-1.5 py-0.5 rounded-[5px] flex-row items-center gap-0.5 ${
                            currentRoute().name === moreRoute()
                              ? "bg-primary/15"
                              : "hover:bg-accent"
                          }`}
                          onPress={() => {
                            navigate(moreRoute());
                          }}
                        >
                          <Text
                            class={`text-[11px] ${
                              currentRoute().name === moreRoute()
                                ? "text-primary font-medium"
                                : "text-muted-foreground"
                            }`}
                          >
                            {t("common.nav.more")} ›
                          </Text>
                        </Button>
                      </If>
                    </View>
                    <View class="gap-0.5">
                      <Each of={visibleViews()} key={(name) => name}>
                        {(name) => <NavRow name={name() as RouteName} shortcutMap={shortcutMap} />}
                      </Each>
                    </View>
                  </View>
                );
              }}
            </Each>

            <View class="gap-0.5 pt-2 border-t border-border/60">
              <NavRow name={PENULTIMATE_VIEW} shortcutMap={shortcutMap} />
              <NavRow name={LAST_VIEW} shortcutMap={shortcutMap} />
            </View>
          </View>
        </Scroll>

        <View class="p-2 border-t border-border/60 gap-1.5">
          <BookSidebarEntry collapsed={() => false} />
          <View class="flex-row items-center gap-1.5">
            <Button
              testID="theme-toggle-btn"
              class="flex-1 h-7 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent"
              onPress={() => {
                toggleTheme();
              }}
            >
              <Text class="text-[11px] text-secondary-foreground">
                {isDarkColorScheme() ? "Light" : "Dark"}
              </Text>
            </Button>
            <Button
              testID="locale-toggle-btn"
              class="flex-1 h-7 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent"
              onPress={() => {
                toggleLocale();
              }}
            >
              <Text class="text-[11px] text-secondary-foreground">
                {currentLocale() === "zh-CN" ? "English" : "中文"}
              </Text>
            </Button>
          </View>
        </View>
      </View>
    </If>
  );
}
