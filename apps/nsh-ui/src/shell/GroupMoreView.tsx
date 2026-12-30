import { cleanup, computed, Text, View } from "nsh";
import { Tab, Tabs } from "nsh/base";
import { isAvailable as isDesktopAvailable, Menu } from "nsh/desktop";
import { t } from "nsh/i18n";
import { isFeatureClosed } from "../state/featureToggles";
import { showShortcutHints } from "../state/responsive";
import {
  currentRoute,
  currentRouteName,
  featureOfView,
  groupMoreIdOf,
  setRouteQuery,
  viewLabel,
  type RouteName,
} from "../state/router";
import { onTabShortcut, tabShortcutHint } from "../state/shortcuts";
import {
  applyMoveBackToSidebar,
  isGroupFull,
  sidebarContainment,
  sidebarGroupOrders,
  type ContainableViewName,
  type SidebarGroupId,
} from "../state/sidebarOrder";
import { RouteContent } from "./RouteContent";

export function GroupMoreView(props: { group: SidebarGroupId }) {
  const groupFull = () => isGroupFull(sidebarGroupOrders()[props.group]);
  const tabs = () =>
    sidebarContainment()[props.group].filter((name) => {
      const feature = featureOfView(name);
      return !feature || !isFeatureClosed(feature);
    });

  const activeTab = computed<ContainableViewName | null>(() => {
    const list = tabs();
    if (list.length === 0) return null;
    const requested = currentRoute().query?.tab;
    if (typeof requested === "string" && (list as readonly string[]).includes(requested)) {
      return requested as ContainableViewName;
    }
    return list[0];
  });

  const offTabShortcut = onTabShortcut(1, (index) => {
    if (groupMoreIdOf(currentRouteName()) !== props.group) return;
    const target = tabs()[index];
    if (!target) return;
    setRouteQuery({ tab: target });
  });

  cleanup(() => {
    offTabShortcut();
  });

  const openTabContextMenu = (name: ContainableViewName, at?: { x: number; y: number }) => {
    if (!isDesktopAvailable) return;
    const full = groupFull();
    void Menu.popup(
      [
        {
          label: t("common.sidebarContainment.backToSidebar"),
          disabled: full,
          onSelect: () => {
            applyMoveBackToSidebar(name);
          },
        },
      ],
      at,
    );
  };

  return (
    <View testID={`group-more-view-${props.group}`} class="flex-1 min-h-0 gap-3">
      <If
        when={tabs().length > 0}
        else={
          <View class="flex-1 items-center justify-center rounded-[12px] border border-border bg-card p-6">
            <Text class="text-[13px] text-muted-foreground">
              {t("common.sidebarContainment.intoMore")}
            </Text>
          </View>
        }
      >
        <Tabs
          orientation="horizontal"
          accessibilityLabel={t(`common.nav.${props.group}-more`)}
          class="flex-row items-center gap-1 border-b border-border"
          indicatorClass="bottom-0 h-[2px] rounded-full bg-primary"
        >
          <Each of={tabs()} key={(name) => name}>
            {(name, idx) => {
              const selected = () => activeTab() === name();
              const hint = () => tabShortcutHint(1, idx());
              return (
                <Tab
                  testID={`more-tab-${name()}`}
                  selected={selected()}
                  class={`h-9 px-3 rounded-t-[6px] flex-row items-center gap-1.5 justify-center ${
                    selected() ? "" : "hover:bg-accent/60"
                  }`}
                  onPress={() => {
                    setRouteQuery({ tab: name() });
                  }}
                  onContextMenu={(e) => {
                    openTabContextMenu(name(), e.pagePosition);
                  }}
                >
                  <Text
                    class={`text-[13px] ${
                      selected() ? "font-semibold text-primary" : "text-muted-foreground"
                    }`}
                  >
                    {viewLabel(name())}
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

        <If when={activeTab() !== null}>
          <View class="flex-1 min-h-0">
            <RouteContent
              routeName={computed(() => (activeTab() ?? "dashboard") as RouteName)}
              embedded
            />
          </View>
        </If>
      </If>
    </View>
  );
}
