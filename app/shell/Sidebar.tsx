import { computed, fontScale, locale, Scroll, Text, View } from "nsh";
import { Button, Tab, Tabs } from "nsh/base";
import { isAvailable as isDesktopAvailable, Menu } from "nsh/desktop";
import { t } from "nsh/i18n";
import { amountPrivacyEnabled } from "../money";
import {
  localeSetting,
  sidebarCollapsed,
  toggleAmountPrivacy,
  toggleSidebarCollapsed,
} from "../state/appStore";
import { updateBadgeVisible } from "../state/appUpdate";
import { closedFeatures, isFeatureClosed } from "../state/featureToggles";
import { isDesktopOnlyRoute, showShortcutHints } from "../state/responsive";
import {
  activeNavKey,
  currentRouteName,
  featureOfView,
  navigate,
  viewLabel,
  type RouteName,
} from "../state/router";
import {
  SHORTCUTS_HELP_SHORTCUT,
  deriveViewShortcuts,
  openShortcutsHelp,
  shortcutHintForKey,
  shortcutLabel,
} from "../state/shortcuts";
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
import { EyeIcon } from "./EyeIcon";
import { ActionIcon, AppIcon, NavIcon } from "../components";

function openSortContextMenu(name: ContainableViewName, at?: { x: number; y: number }): void {
  if (!isDesktopAvailable) return;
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

function NavRow(props: {
  name: RouteName;
  collapsed: () => boolean;
  shortcutMap: () => Map<string, string | null>;
}) {
  const isActive = () => activeNavKey() === props.name;
  const key = () => props.shortcutMap().get(props.name) ?? null;
  const showUpdateDot = () => props.name === "settings" && updateBadgeVisible();

  return (
    <Tab
      testID={`nav-item-${props.name}`}
      accessibilityLabel={viewLabel(props.name)}
      selected={isActive()}
      class={`min-h-8 py-1 rounded-[8px] flex-row items-center transition-colors focus-visible:outline-2 focus-visible:outline-ring/70 ${
        props.collapsed() ? "w-full justify-center px-0" : "w-full justify-between px-2.5 gap-2"
      } ${isActive() ? "bg-accent/60" : "hover:bg-accent/40"}`}
      onPress={() => {
        navigate(props.name);
      }}
      onContextMenu={(e) => {
        if (!isSidebarMember(props.name)) return;
        openSortContextMenu(props.name as ContainableViewName, e.pagePosition);
      }}
    >
      <If
        when={!props.collapsed()}
        else={
          <View class="relative w-5 h-5 items-center justify-center shrink-0">
            <NavIcon
              name={() => props.name}
              tone={() => (isActive() ? "primary" : "muted")}
              size={16}
            />
            <If when={showUpdateDot()}>
              <View
                testID="nav-settings-update-dot"
                class="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-primary"
              />
            </If>
          </View>
        }
      >
        <View class="flex-row items-center gap-2 min-w-0 flex-1">
          <View class="w-5 h-5 items-center justify-center shrink-0">
            <NavIcon
              name={() => props.name}
              tone={() => (isActive() ? "primary" : "muted")}
              size={15}
            />
          </View>
          <Text
            class={`min-w-0 shrink text-[13px] truncate ${
              isActive() ? "font-semibold text-foreground" : "text-secondary-foreground"
            }`}
          >
            {viewLabel(props.name)}
          </Text>
          <If when={showUpdateDot()}>
            <View
              testID="nav-settings-update-dot"
              class="w-2 h-2 rounded-full bg-primary shrink-0"
            />
          </If>
        </View>
        <If when={showShortcutHints() && key() !== null}>
          <Text class="text-[11px] text-muted-foreground/70 shrink-0 whitespace-nowrap">
            {shortcutHintForKey(key() ?? "")}
          </Text>
        </If>
      </If>
    </Tab>
  );
}

export function Sidebar() {
  const collapsed = () => sidebarCollapsed();
  const isEnLocale = () => {
    const pref = localeSetting();
    return (pref === "system" ? locale() : pref).startsWith("en");
  };
  const sidebarWidth = () => {
    if (collapsed()) return 56;
    const scale = Math.max(1, fontScale());
    const scaledWidth = (textWidth: number, chromeWidth: number) =>
      Math.round(chromeWidth + textWidth * scale);
    return isEnLocale() ? scaledWidth(151, 73) : scaledWidth(77, 119);
  };
  const shortcutMap = computed(() => {
    const list = deriveViewShortcuts(sidebarGroupOrders(), closedFeatures());
    const map = new Map<string, string | null>();
    for (const item of list) map.set(item.name, item.key);
    return map;
  });

  return (
    <View
      testID="desktop-sidebar"
      class="shrink-0 h-full bg-card border-r border-border flex-col"
      style={{ width: sidebarWidth() }}
    >
      <If
        when={!collapsed()}
        else={
          <View class="py-2.5 px-2 items-center gap-1.5 border-b border-border/60">
            <Button
              testID="sidebar-expand-btn"
              accessibilityLabel="expand"
              class="w-8 h-8 rounded-[6px] items-center justify-center hover:bg-accent"
              onPress={() => {
                toggleSidebarCollapsed();
              }}
            >
              <ActionIcon name="chevron-right" tone="muted" size={14} />
            </Button>
            <Button
              testID="privacy-toggle-btn"
              accessibilityLabel={
                amountPrivacyEnabled()
                  ? t("common.amountPrivacy.show")
                  : t("common.amountPrivacy.hide")
              }
              class={`w-8 h-8 rounded-[6px] items-center justify-center ${
                amountPrivacyEnabled() ? "bg-primary/15" : "hover:bg-accent"
              }`}
              onPress={() => {
                toggleAmountPrivacy();
              }}
            >
              <EyeIcon closed={amountPrivacyEnabled} size={15} />
            </Button>
          </View>
        }
      >
        <View class="px-3 pt-3 pb-2 flex-row items-center justify-between gap-1.5 border-b border-border/60">
          <View class="flex-row items-center gap-2 min-w-0 flex-1">
            <AppIcon size={20} />
            <Text class="flex-1 min-w-0 text-[15px] font-semibold text-card-foreground truncate">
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
              <EyeIcon closed={amountPrivacyEnabled} size={15} />
            </Button>
            <Button
              testID="sidebar-collapse-btn"
              accessibilityLabel="collapse"
              class="w-7 h-7 rounded-[6px] items-center justify-center hover:bg-accent"
              onPress={() => {
                toggleSidebarCollapsed();
              }}
            >
              <ActionIcon name="chevron-left" tone="muted" size={13} />
            </Button>
          </View>
        </View>
      </If>

      <Scroll class="flex-1 min-h-0 px-2 py-2.5">
        <Tabs
          orientation="vertical"
          accessibilityLabel={t("common.app.name")}
          class={collapsed() ? "gap-2" : "gap-3"}
          indicatorClass="-left-1 w-[2px] rounded-full bg-primary"
        >
          <View class="gap-0.5">
            <NavRow name={FIRST_VIEW} collapsed={collapsed} shortcutMap={shortcutMap} />
          </View>

          <Each of={sidebarGroups()} key={(g) => g.id}>
            {(group) => {
              const isViewHidden = (name: string) => {
                const feature = featureOfView(name);
                return feature ? isFeatureClosed(feature) : false;
              };
              const visibleContainment = () =>
                sidebarContainment()[group().id].filter((name) => !isViewHidden(name));
              const visibleViews = () => group().views.filter((name) => !isViewHidden(name));
              const moreRoute = () => `${group().id}-more` as RouteName;

              return (
                <View class={collapsed() ? "gap-0.5 pt-2 border-t border-border/60" : "gap-1"}>
                  <If when={!collapsed()}>
                    <View class="px-2 flex-row items-center justify-between gap-1">
                      <Text class="flex-1 min-w-0 text-[11px] font-medium text-muted-foreground truncate">
                        {t(`common.sidebarGroup.${group().id}`)}
                      </Text>
                      <If when={visibleContainment().length > 0}>
                        <Button
                          testID={`group-more-${group().id}`}
                          class={`shrink-0 px-1.5 py-0.5 rounded-[5px] flex-row items-center gap-0.5 ${
                            currentRouteName() === moreRoute() ? "bg-primary/15" : "hover:bg-accent"
                          }`}
                          onPress={() => {
                            navigate(moreRoute());
                          }}
                        >
                          <Text
                            class={`text-[11px] whitespace-nowrap ${
                              currentRouteName() === moreRoute()
                                ? "text-primary font-medium"
                                : "text-muted-foreground"
                            }`}
                          >
                            {t("common.nav.more")} ›
                          </Text>
                        </Button>
                      </If>
                    </View>
                  </If>
                  <View class="gap-0.5">
                    <Each of={visibleViews()} key={(name) => name}>
                      {(name) => (
                        <NavRow
                          name={name() as RouteName}
                          collapsed={collapsed}
                          shortcutMap={shortcutMap}
                        />
                      )}
                    </Each>
                    <If when={collapsed() && visibleContainment().length > 0}>
                      <Button
                        testID={`group-more-${group().id}`}
                        accessibilityLabel={t("common.nav.more")}
                        class={`w-full h-7 rounded-[6px] items-center justify-center ${
                          currentRouteName() === moreRoute() ? "bg-primary/15" : "hover:bg-accent"
                        }`}
                        onPress={() => {
                          navigate(moreRoute());
                        }}
                      >
                        <Text
                          class={`text-[12px] leading-[1] ${
                            currentRouteName() === moreRoute()
                              ? "text-primary font-medium"
                              : "text-muted-foreground"
                          }`}
                        >
                          ⋯
                        </Text>
                      </Button>
                    </If>
                  </View>
                </View>
              );
            }}
          </Each>

          <View class="gap-0.5 pt-2 border-t border-border/60">
            <If when={!isDesktopOnlyRoute(PENULTIMATE_VIEW)}>
              <NavRow name={PENULTIMATE_VIEW} collapsed={collapsed} shortcutMap={shortcutMap} />
            </If>
            <NavRow name={LAST_VIEW} collapsed={collapsed} shortcutMap={shortcutMap} />
          </View>
        </Tabs>
      </Scroll>

      <View class={`p-2 border-t border-border/60 gap-1 ${collapsed() ? "items-center" : ""}`}>
        <If when={showShortcutHints()}>
          <Button
            testID="shortcuts-help-btn"
            accessibilityLabel={t("common.shortcuts.title")}
            class={`min-h-7 py-1 rounded-[7px] flex-row items-center transition-colors hover:bg-accent/50 ${
              collapsed() ? "w-8 justify-center px-0" : "w-full justify-between px-2.5 gap-2"
            }`}
            onPress={() => {
              openShortcutsHelp();
            }}
          >
            <View class={`flex-row items-center gap-2 min-w-0 ${collapsed() ? "" : "flex-1"}`}>
              <ActionIcon name="help" tone="muted" size={14} />
              <If when={!collapsed()}>
                <Text class="flex-1 min-w-0 text-[12px] text-muted-foreground truncate">
                  {t("common.shortcuts.openButton")}
                </Text>
              </If>
            </View>
            <If when={!collapsed()}>
              <Text class="text-[11px] text-muted-foreground/70 shrink-0 whitespace-nowrap">
                {shortcutLabel(SHORTCUTS_HELP_SHORTCUT, "Ctrl+/")}
              </Text>
            </If>
          </Button>
        </If>
        <BookSidebarEntry collapsed={collapsed} />
      </View>
    </View>
  );
}
