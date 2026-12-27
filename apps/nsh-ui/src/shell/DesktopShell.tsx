import { Overlay, Text, View } from "nsh";
import { Button } from "nsh/base";
import { t } from "../../i18n";
import { amountPrivacyEnabled } from "../../money";
import { sidebarCollapsed, toggleAmountPrivacy, toggleSidebarCollapsed } from "../state/appStore";
import { canGoBack, currentRoute, goBack, groupMoreIdOf, pageTitle } from "../state/router";
import type { SidebarGroupId } from "../state/sidebarOrder";
import { DashboardView } from "../dashboard/DashboardView";
import { BookSidebarEntry } from "./BookSidebarEntry";
import { GroupMoreView } from "./GroupMoreView";
import { Sidebar } from "./Sidebar";
import { ViewPlaceholder } from "./ViewPlaceholder";

export function DesktopShell() {
  const groupIdOfRoute = (): SidebarGroupId | null => groupMoreIdOf(currentRoute().name);
  const isGroupMore = () => groupIdOfRoute() !== null;
  const isDashboard = () => currentRoute().name === "dashboard";

  return (
    <View testID="desktop-shell" class="flex-1 flex-row bg-background">
      <Sidebar />

      <View class="flex-1 min-w-0 h-full px-6 pt-4 gap-3">
        <View class="flex-row items-center justify-between gap-3">
          <View class="flex-row items-center gap-2 min-w-0">
            <If when={sidebarCollapsed()}>
              <Button
                testID="sidebar-expand-btn"
                accessibilityLabel="expand"
                class="w-8 h-8 rounded-[8px] border border-border bg-card items-center justify-center hover:bg-accent"
                onPress={() => {
                  toggleSidebarCollapsed();
                }}
              >
                <Text class="text-[13px] text-foreground">›</Text>
              </Button>
            </If>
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
          <If
            when={isGroupMore()}
            else={
              <If when={isDashboard()} else={<ViewPlaceholder routeName={currentRoute().name} />}>
                <DashboardView />
              </If>
            }
          >
            <GroupMoreView group={groupIdOfRoute() ?? "bookkeeping"} />
          </If>
        </View>
      </View>

      <If when={sidebarCollapsed()}>
        <Overlay class="fixed left-3 bottom-3 z-20 flex-row items-center gap-2 pointer-events-box-none">
          <BookSidebarEntry collapsed={() => true} />
          <Button
            testID="amount-privacy-float"
            accessibilityLabel={
              amountPrivacyEnabled()
                ? t("common.amountPrivacy.show")
                : t("common.amountPrivacy.hide")
            }
            class="w-9 h-9 rounded-full border border-border bg-card shadow-md items-center justify-center hover:bg-accent"
            onPress={() => {
              toggleAmountPrivacy();
            }}
          >
            <Text
              class={`text-[12px] font-semibold ${amountPrivacyEnabled() ? "text-primary" : "text-foreground"}`}
            >
              {amountPrivacyEnabled() ? "隐" : "显"}
            </Text>
          </Button>
        </Overlay>
      </If>
    </View>
  );
}
