import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { isAvailable as isDesktopAvailable, Menu } from "nsh/desktop";
import { t } from "../../i18n";
import { isFeatureClosed } from "../state/featureToggles";
import { currentRoute, replaceRoute, viewLabel, type RouteName } from "../state/router";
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
      <If when={groupFull() && tabs().length > 0}>
        <View
          testID="group-more-full-hint"
          class="rounded-[8px] border border-warning/40 bg-warning/10 px-3 py-2"
        >
          <Text class="text-[12px] text-warning">
            {t("common.sidebarContainment.backBlockedFull")}
          </Text>
        </View>
      </If>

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
            {(name) => {
              const selected = () => activeTab() === name();
              return (
                <Button
                  testID={`more-tab-${name()}`}
                  class={`h-8 px-3 rounded-[7px] flex-row items-center gap-1.5 justify-center ${
                    selected() ? "bg-accent" : "hover:bg-accent/60"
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
                      selected() ? "font-semibold text-foreground" : "text-muted-foreground"
                    }`}
                  >
                    {viewLabel(name())}
                  </Text>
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
