import { cleanup, Text, View } from "nsh";
import { Button } from "nsh/base";
import { isAvailable as isDesktopAvailable, Menu } from "nsh/desktop";
import { t } from "../i18n";
import { isFeatureClosed } from "../state/featureToggles";
import { showShortcutHints } from "../state/responsive";
import {
  currentRoute,
  groupMoreIdOf,
  replaceRoute,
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
  const tabs = () => sidebarContainment()[props.group].filter((name) => !isFeatureClosed(name));

  const activeTab = (): ContainableViewName | null => {
    const list = tabs();
    if (list.length === 0) return null;
    const requested = currentRoute().query?.tab;
    if (typeof requested === "string" && (list as readonly string[]).includes(requested)) {
      return requested as ContainableViewName;
    }
    return list[0];
  };

  const offTabShortcut = onTabShortcut(1, (index) => {
    if (groupMoreIdOf(currentRoute().name) !== props.group) return;
    const target = tabs()[index];
    if (!target) return;
    replaceRoute(currentRoute().name, {
      ...currentRoute().query,
      tab: target,
    });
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
        <View class="flex-row items-center gap-1 border-b border-border pb-1.5">
          <Each of={tabs()} key={(name) => name}>
            {(name, idx) => {
              const selected = () => activeTab() === name();
              const hint = () => tabShortcutHint(1, idx());
              return (
                <Button
                  testID={`more-tab-${name()}`}
                  class={`h-8 px-3 rounded-[7px] border flex-row items-center gap-1.5 justify-center ${
                    selected()
                      ? "border-primary/50 bg-primary/15"
                      : "border-transparent hover:bg-accent/60"
                  }`}
                  onPress={() => {
                    replaceRoute(currentRoute().name, {
                      ...currentRoute().query,
                      tab: name(),
                    });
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
                </Button>
              );
            }}
          </Each>
        </View>

        <If when={activeTab() !== null}>
          <View class="flex-1 min-h-0">
            <RouteContent routeName={() => (activeTab() ?? "dashboard") as RouteName} embedded />
          </View>
        </If>
      </If>
    </View>
  );
}
