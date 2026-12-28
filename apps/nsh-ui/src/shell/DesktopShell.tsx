import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { canGoBack, currentRoute, goBack, groupMoreIdOf, pageTitle } from "../state/router";
import type { SidebarGroupId } from "../state/sidebarOrder";
import { GroupMoreView } from "./GroupMoreView";
import { RouteContent } from "./RouteContent";
import { Sidebar } from "./Sidebar";

export function DesktopShell() {
  const groupIdOfRoute = (): SidebarGroupId | null => groupMoreIdOf(currentRoute().name);
  const isGroupMore = () => groupIdOfRoute() !== null;

  return (
    <View testID="desktop-shell" class="flex-1 flex-row bg-background">
      <Sidebar />

      <View class="flex-1 min-w-0 h-full px-6 pt-4 gap-3">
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
                <Text class="text-[13px] text-foreground">‹</Text>
              </Button>
            </If>
            <Text testID="page-title" class="text-[20px] font-semibold text-foreground truncate">
              {pageTitle()}
            </Text>
          </View>
        </View>

        <View class="flex-1 min-h-0">
          <If when={isGroupMore()} else={<RouteContent routeName={() => currentRoute().name} />}>
            <GroupMoreView group={groupIdOfRoute() ?? "bookkeeping"} />
          </If>
        </View>
      </View>
    </View>
  );
}
