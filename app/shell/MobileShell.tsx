import { computed, Keyboard, locale, Scroll, signal, Text, View, windowSize } from "nsh";
import { Button, Sheet } from "nsh/base";
import { t } from "nsh/i18n";
import { amountPrivacyEnabled } from "../money";
import { isDarkColorScheme } from "../theme";
import { AppIcon, SCROLL_WHEEL_LINE_HEIGHT_PX, scrollWheelLineHeight } from "../components";
import { useOverlay } from "../components/useOverlay";
import { toggleAmountPrivacy, toggleLocale, toggleTheme } from "../state/appStore";
import { isFeatureClosed } from "../state/featureToggles";
import { isDesktopOnlyRoute, safeAreaPaddingStyle } from "../state/responsive";
import {
  activeGroupMoreId,
  activeNavKey,
  canGoBack,
  currentRouteName,
  featureOfView,
  goBack,
  navigate,
  pageTitle,
  viewLabel,
  type RouteName,
} from "../state/router";
import {
  FIRST_VIEW,
  LAST_VIEW,
  PENULTIMATE_VIEW,
  sidebarContainment,
  sidebarGroups,
  type ContainableViewName,
} from "../state/sidebarOrder";
import { BookSidebarEntry } from "./BookSidebarEntry";
import { EyeIcon } from "./EyeIcon";
import { GroupMoreView } from "./GroupMoreView";
import { NavIcon } from "../components/NavIcon";
import { RouteContent } from "./RouteContent";

function DrawerNavItem(props: { name: RouteName; onSelect: (name: RouteName) => void }) {
  const isActive = () => activeNavKey() === props.name;
  return (
    <Button
      testID={`mobile-nav-item-${props.name}`}
      accessibilityLabel={viewLabel(props.name)}
      class={`w-full h-12 px-3 rounded-[10px] flex-row items-center justify-start gap-3 ${
        isActive() ? "bg-accent" : "active:bg-accent/70"
      }`}
      onPress={() => {
        props.onSelect(props.name);
      }}
    >
      <View class="w-6 h-6 items-center justify-center shrink-0">
        <NavIcon
          name={() => props.name}
          tone={() => (isActive() ? "primary" : "muted")}
          size={17}
        />
      </View>
      <Text
        class={`text-[15px] truncate ${
          isActive() ? "font-semibold text-foreground" : "text-secondary-foreground"
        }`}
      >
        {viewLabel(props.name)}
      </Text>
    </Button>
  );
}

function DesktopOnlyNotice() {
  return (
    <View testID="mobile-desktop-only-notice" class="flex-1 items-center justify-center p-6">
      <View class="w-full max-w-[360px] rounded-[12px] border border-border bg-card p-5 gap-3 items-center">
        <Text class="text-[16px] font-semibold text-card-foreground text-center">
          {pageTitle()}
        </Text>
        <Text class="text-[13px] leading-[1.5] text-muted-foreground text-center">
          {t("common.mobile.desktopOnlyHint")}
        </Text>
        <Button
          testID="mobile-desktop-only-back"
          class="h-12 px-5 rounded-[8px] bg-primary items-center justify-center"
          onPress={() => {
            navigate("dashboard");
          }}
        >
          <Text class="text-[14px] font-medium text-primary-foreground">
            {viewLabel("dashboard")}
          </Text>
        </Button>
      </View>
    </View>
  );
}

export function MobileShell() {
  const drawerOpen = signal(false);

  useOverlay("sheet:mobile-nav", drawerOpen, () => {
    if (!drawerOpen()) return false;
    drawerOpen.set(false);
    return true;
  });

  const isGroupMore = computed(() => activeGroupMoreId() !== null);
  const isBlockedOnMobile = computed(() => isDesktopOnlyRoute(currentRouteName()));

  const selectRoute = (name: RouteName) => {
    Keyboard.dismiss();
    drawerOpen.set(false);
    navigate(name);
  };

  const filterVisible = (views: readonly ContainableViewName[]): RouteName[] => {
    const out: RouteName[] = [];
    for (const name of views) {
      const route = name as RouteName;
      const feature = featureOfView(name);
      if (feature && isFeatureClosed(feature)) continue;
      if (isDesktopOnlyRoute(route)) continue;
      out.push(route);
    }
    return out;
  };

  return (
    <View testID="mobile-shell" class="flex-1 bg-background flex-col">
      <View
        testID="mobile-topbar"
        class="h-14 px-2 bg-card border-b border-border flex-row items-center justify-between gap-1 shrink-0"
      >
        <View class="flex-row items-center gap-0.5 min-w-0 flex-1">
          <Button
            testID="mobile-menu-btn"
            accessibilityLabel={t("common.nav.openDrawer")}
            class="w-12 h-12 rounded-[10px] items-center justify-center active:bg-accent shrink-0"
            onPress={() => {
              Keyboard.dismiss();
              drawerOpen.set(true);
            }}
          >
            <Text class="text-[20px] leading-[1] text-foreground">≡</Text>
          </Button>
          <If when={canGoBack()}>
            <Button
              testID="mobile-back-btn"
              accessibilityLabel={t("common.mobile.back")}
              class="w-12 h-12 rounded-[10px] items-center justify-center active:bg-accent shrink-0"
              onPress={() => {
                goBack();
              }}
            >
              <Text class="text-[20px] leading-[1] text-foreground">‹</Text>
            </Button>
          </If>
          <Text testID="page-title" class="text-[17px] font-semibold text-foreground truncate px-1">
            {pageTitle()}
          </Text>
        </View>

        <Button
          testID="mobile-privacy-btn"
          accessibilityLabel={
            amountPrivacyEnabled() ? t("common.amountPrivacy.show") : t("common.amountPrivacy.hide")
          }
          class={`w-12 h-12 rounded-[10px] items-center justify-center shrink-0 ${
            amountPrivacyEnabled() ? "bg-primary/15" : "active:bg-accent"
          }`}
          onPress={() => {
            toggleAmountPrivacy();
          }}
        >
          <EyeIcon
            closed={amountPrivacyEnabled}
            tone={() => (amountPrivacyEnabled() ? "primary" : "foreground")}
            size={18}
          />
        </Button>
      </View>

      <View class="flex-1 min-h-0 px-3 pt-2.5">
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

      <Sheet
        side="left"
        open={drawerOpen()}
        closeOnEscape
        closeOnBackdropPress
        accessibilityLabel={t("common.nav.openDrawer")}
        backdropClass="bg-black/45"
        popupClass="h-full bg-card border-r border-border flex-col"
        popupStyle={{ width: Math.min(280, Math.floor(windowSize().width * 0.85)) }}
        onOpenChange={(e) => {
          drawerOpen.set(Boolean(e.open));
        }}
      >
        <View
          testID="mobile-nav-drawer"
          class="flex-1 flex-col bg-card"
          style={(() => {
            const p = safeAreaPaddingStyle();
            return {
              paddingTop: p.paddingTop,
              paddingBottom: p.paddingBottom,
              paddingLeft: p.paddingLeft,
            };
          })()}
        >
          <View class="px-3 py-2 flex-row items-center justify-between gap-2 border-b border-border/60 shrink-0">
            <View class="flex-row items-center gap-2 min-w-0 flex-1 px-1">
              <AppIcon size={22} />
              <Text class="text-[16px] font-semibold text-card-foreground truncate">
                {t("common.app.name")}
              </Text>
            </View>
            <Button
              testID="mobile-nav-close-btn"
              accessibilityLabel={t("common.nav.closeDrawer")}
              class="w-12 h-12 rounded-[10px] items-center justify-center active:bg-accent shrink-0"
              onPress={() => {
                drawerOpen.set(false);
              }}
            >
              <Text class="text-[18px] text-muted-foreground">×</Text>
            </Button>
          </View>

          <Scroll
            smoothWheel
            wheelLineHeight={scrollWheelLineHeight(SCROLL_WHEEL_LINE_HEIGHT_PX)}
            class="flex-1 min-h-0 px-2 py-2"
          >
            <View class="gap-3">
              <View class="gap-1">
                <DrawerNavItem name={FIRST_VIEW} onSelect={selectRoute} />
              </View>

              <Each of={sidebarGroups()} key={(g) => g.id}>
                {(group) => {
                  const mainViews = () => filterVisible(group().views);
                  const containedViews = () =>
                    filterVisible(sidebarContainment()[group().id]).filter(
                      (name) => !mainViews().includes(name),
                    );
                  return (
                    <If when={mainViews().length > 0 || containedViews().length > 0}>
                      <View class="gap-1">
                        <Text class="px-3 pt-1 text-[12px] font-medium text-muted-foreground">
                          {t(`common.sidebarGroup.${group().id}`)}
                        </Text>
                        <View class="gap-0.5">
                          <Each of={mainViews()} key={(name) => name}>
                            {(name) => <DrawerNavItem name={name()} onSelect={selectRoute} />}
                          </Each>
                        </View>
                        <If when={containedViews().length > 0}>
                          <View class="gap-0.5 pt-1 pl-2 border-l border-border/60 ml-3">
                            <Text class="px-2 text-[11px] text-muted-foreground/80">
                              {t("common.nav.more")}
                            </Text>
                            <Each of={containedViews()} key={(name) => name}>
                              {(name) => <DrawerNavItem name={name()} onSelect={selectRoute} />}
                            </Each>
                          </View>
                        </If>
                      </View>
                    </If>
                  );
                }}
              </Each>

              <View class="gap-1 pt-2 border-t border-border/60">
                <If when={!isDesktopOnlyRoute(PENULTIMATE_VIEW)}>
                  <DrawerNavItem name={PENULTIMATE_VIEW} onSelect={selectRoute} />
                </If>
                <DrawerNavItem name={LAST_VIEW} onSelect={selectRoute} />
              </View>
            </View>
          </Scroll>

          <View class="p-3 border-t border-border/60 gap-2 shrink-0">
            <BookSidebarEntry collapsed={() => false} />
            <View class="flex-row items-center gap-2">
              <Button
                testID="mobile-theme-toggle-btn"
                class="flex-1 h-12 rounded-[8px] border border-border bg-secondary items-center justify-center active:bg-accent"
                onPress={() => {
                  toggleTheme();
                }}
              >
                <Text class="text-[13px] font-medium text-secondary-foreground">
                  {isDarkColorScheme() ? "Light" : "Dark"}
                </Text>
              </Button>
              <Button
                testID="mobile-locale-toggle-btn"
                class="flex-1 h-12 rounded-[8px] border border-border bg-secondary items-center justify-center active:bg-accent"
                onPress={() => {
                  toggleLocale();
                }}
              >
                <Text class="text-[13px] font-medium text-secondary-foreground">
                  {locale().startsWith("zh") ? t("common.language.en") : t("common.language.zh")}
                </Text>
              </Button>
            </View>
          </View>
        </View>
      </Sheet>
    </View>
  );
}
