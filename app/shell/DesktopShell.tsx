import { computed, platform, Text, View } from "nsh";
import { Button } from "nsh/base";
import { isAvailable as isDesktopAvailable } from "nsh/desktop";
import { ActionIcon } from "../components";
import { sidebarCollapsed } from "../state/appStore";
import { isDesktopOnlyRoute } from "../state/responsive";
import {
  activeGroupMoreId,
  canGoBack,
  currentRouteName,
  goBack,
  isSubRoute,
  pageTitle,
} from "../state/router";
import { ActiveAgentBookSwitchModal } from "./ActiveAgentBookSwitchModal";
import { DesktopOnlyNotice } from "./DesktopOnlyNotice";
import { GroupMoreView } from "./GroupMoreView";
import { RouteContent } from "./RouteContent";
import { ShortcutsModal } from "./ShortcutsModal";
import { Sidebar } from "./Sidebar";

export function DesktopShell() {
  const isGroupMore = computed(() => activeGroupMoreId() !== null);
  const isBlockedOnMobile = computed(() => isDesktopOnlyRoute(currentRouteName()));
  const showHeader = computed(() => sidebarCollapsed() || isSubRoute());

  return (
    <View testID="desktop-shell" class="flex-1 flex-row bg-background">
      <Sidebar />

      <View class="flex-1 min-w-0 h-full px-6 pt-4 gap-3">
        <If when={showHeader()}>
          <View class="flex-row items-center justify-between gap-3">
            <View class="flex-row items-center gap-2 min-w-0">
              <If when={canGoBack()}>
                <Button
                  testID="nav-back-btn"
                  accessibilityLabel="back"
                  class="w-8 h-8 rounded-[8px] border border-border bg-card items-center justify-center hover:bg-accent"
                  onPress={() => {
                    goBack();
                  }}
                >
                  <ActionIcon name="chevron-left" tone="foreground" size={14} />
                </Button>
              </If>
              <Text testID="page-title" class="text-[20px] font-semibold text-foreground truncate">
                {pageTitle()}
              </Text>
            </View>
          </View>
        </If>

        <View class="flex-1 min-h-0">
          <If
            when={isBlockedOnMobile()}
            else={
              <If when={isGroupMore()} else={<RouteContent routeName={currentRouteName} />}>
                <GroupMoreView group={activeGroupMoreId() ?? "bookkeeping"} />
              </If>
            }
          >
            <DesktopOnlyNotice />
          </If>
        </View>
      </View>
      <If when={isDesktopAvailable}>
        <ActiveAgentBookSwitchModal />
      </If>
      <If when={platform.desktop}>
        <ShortcutsModal />
      </If>
    </View>
  );
}
