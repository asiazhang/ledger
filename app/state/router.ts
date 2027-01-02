import { computed, signal, type Accessor } from "nsh";
import { t, type TranslationKey } from "nsh/i18n";
import { isClosableFeature, isFeatureClosed, type ClosableFeatureId } from "./featureToggles";
import {
  groupOfView,
  isViewContained,
  sidebarContainment,
  type ContainableViewName,
  type SidebarGroupId,
} from "./sidebarOrder";
import { loadLocal, saveLocal } from "./storage";
import { toastWarning } from "./toast";

export const LAST_ROUTE_STORAGE_KEY = "last_route_name";

export type RouteName =
  | "dashboard"
  | "transactions"
  | "search"
  | "accounts"
  | "reports"
  | "investments"
  | "subscriptions"
  | "installments"
  | "transfers"
  | "savingsGoals"
  | "pension"
  | "pensionSetup"
  | "items"
  | "policies"
  | "merchants"
  | "loans"
  | "loanDetail"
  | "physicalAssets"
  | "bookkeeping-more"
  | "assets-more"
  | "insights-more"
  | "budget"
  | "ai"
  | "settings";

export interface RouteLocation {
  name: RouteName;
  params?: Record<string, string>;
  query?: Record<string, string>;
}

interface RouteMeta {
  navKey?: RouteName;
  feature?: ClosableFeatureId;
  containmentGroup?: SidebarGroupId;
}

const ROUTE_META: Record<RouteName, RouteMeta> = {
  dashboard: {},
  transactions: {},
  search: {},
  accounts: {},
  reports: { feature: "reports" },
  investments: { feature: "investments" },
  subscriptions: { feature: "scheduled", containmentGroup: "bookkeeping" },
  installments: { feature: "scheduled", containmentGroup: "bookkeeping" },
  transfers: { feature: "scheduled", containmentGroup: "bookkeeping" },
  savingsGoals: { feature: "savingsGoals", containmentGroup: "assets" },
  pension: { feature: "pension" },
  pensionSetup: { feature: "pension", navKey: "pension" },
  items: { feature: "items" },
  policies: { feature: "policies", containmentGroup: "assets" },
  merchants: { feature: "merchants" },
  loans: { feature: "loans", containmentGroup: "bookkeeping" },
  loanDetail: { feature: "loans", navKey: "loans" },
  physicalAssets: { feature: "physicalAssets" },
  "bookkeeping-more": {},
  "assets-more": {},
  "insights-more": {},
  budget: { feature: "budget" },
  ai: {},
  settings: {},
};

const GROUP_MORE_ROUTES: Partial<Record<string, SidebarGroupId>> = {
  "bookkeeping-more": "bookkeeping",
  "assets-more": "assets",
  "insights-more": "insights",
};

export function groupMoreIdOf(name: string): SidebarGroupId | null {
  return GROUP_MORE_ROUTES[name] ?? null;
}

const ROUTE_NAMES = new Set<string>(Object.keys(ROUTE_META));

export function isRouteName(v: unknown): v is RouteName {
  return typeof v === "string" && ROUTE_NAMES.has(v);
}

const notifiedClosedFeatures = new Set<string>();

export function notifyFeatureClosedOnce(view: string): void {
  if (notifiedClosedFeatures.has(view)) return;
  notifiedClosedFeatures.add(view);
  toastWarning(t("common.featureClosedToast"));
}

export function resetFeatureClosedNotified(): void {
  notifiedClosedFeatures.clear();
}

function hasFocusParam(query?: Record<string, string>): boolean {
  return typeof query?.focus === "string" && query.focus.length > 0;
}

export function featureOfView(name: string): ClosableFeatureId | undefined {
  if (isRouteName(name)) return ROUTE_META[name].feature;
  return isClosableFeature(name) ? name : undefined;
}

function resolveScheduledRedirect(query?: Record<string, string>): RouteLocation {
  const tab = query?.tab;
  const nextQuery: Record<string, string> = { ...query };
  delete nextQuery.tab;
  const cleanQuery = Object.keys(nextQuery).length > 0 ? nextQuery : undefined;
  if (tab === "installments") return { name: "installments", query: cleanQuery };
  if (tab === "transfers") return { name: "transfers", query: cleanQuery };
  if (tab === "loans") return { name: "loans", query: cleanQuery };
  return { name: "subscriptions", query: cleanQuery };
}

function resolveTarget(target: RouteLocation): RouteLocation {
  const rawName = target.name as string;
  if (rawName === "scheduled") {
    return resolveTarget(resolveScheduledRedirect(target.query));
  }
  if (rawName === "insurers") {
    return resolveTarget({
      name: "policies",
      query: { ...target.query, policyTab: "insurers" },
    });
  }
  if (rawName === "more") {
    return resolveTarget({
      name: target.query?.tab === "policies" ? "assets-more" : "bookkeeping-more",
      query: target.query,
    });
  }
  const meta = ROUTE_META[target.name];
  if (meta.feature && isFeatureClosed(meta.feature)) {
    if (!hasFocusParam(target.query)) {
      notifyFeatureClosedOnce(meta.feature);
      return { name: "dashboard" };
    }
  }
  if (groupMoreIdOf(target.name) !== null) {
    const tab = target.query?.tab;
    if (typeof tab === "string") {
      if (tab === "scheduled") {
        const nextQuery: Record<string, string> = { ...target.query };
        delete nextQuery.tab;
        if (typeof target.query?.scheduledTab === "string") {
          nextQuery.tab = target.query.scheduledTab;
          delete nextQuery.scheduledTab;
        }
        return resolveTarget(resolveScheduledRedirect(nextQuery));
      }
      if (tab === "insurers") {
        const nextQuery: Record<string, string> = { ...target.query, policyTab: "insurers" };
        delete nextQuery.tab;
        return resolveTarget({ name: "policies", query: nextQuery });
      }
      const feature = featureOfView(tab);
      if (feature && isFeatureClosed(feature)) {
        const nextQuery: Record<string, string> = { ...target.query };
        delete nextQuery.tab;
        return resolveTarget({ name: tab as RouteName, query: nextQuery });
      }
    }
  }
  if (meta.containmentGroup && isViewContained(target.name as ContainableViewName)) {
    return {
      name: `${meta.containmentGroup}-more` as RouteName,
      query: { ...target.query, tab: target.name },
    };
  }
  return target;
}

const initialRoute: RouteLocation = { name: "dashboard" };

const routeSignal = signal<RouteLocation>(initialRoute);
export const currentRoute: Accessor<RouteLocation> = () => routeSignal();
export const currentRouteName: Accessor<RouteName> = computed(() => routeSignal().name);
export const activeGroupMoreId: Accessor<SidebarGroupId | null> = computed(() =>
  groupMoreIdOf(currentRouteName()),
);
const historyStack: RouteLocation[] = [];

function persistNavKey(route: RouteLocation): void {
  const navKey = ROUTE_META[route.name].navKey ?? route.name;
  saveLocal(LAST_ROUTE_STORAGE_KEY, navKey);
}

function isSameRecord(a?: Record<string, string>, b?: Record<string, string>): boolean {
  const keysA = Object.keys(a ?? {}).filter((k) => a?.[k] !== undefined);
  const keysB = Object.keys(b ?? {}).filter((k) => b?.[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (a?.[k] !== b?.[k]) return false;
  }
  return true;
}

function isSameRoute(a: RouteLocation, b: RouteLocation): boolean {
  return a.name === b.name && isSameRecord(a.query, b.query) && isSameRecord(a.params, b.params);
}

function commitRoute(resolved: RouteLocation): boolean {
  if (isSameRoute(routeSignal(), resolved)) return false;
  routeSignal.set(resolved);
  persistNavKey(resolved);
  return true;
}

export function navigate(
  nameOrLocation: RouteName | RouteLocation,
  query?: Record<string, string>,
): void {
  const input: RouteLocation =
    typeof nameOrLocation === "string" ? { name: nameOrLocation, query } : nameOrLocation;
  const resolved = resolveTarget(input);
  const current = routeSignal();
  if (isSameRoute(current, resolved)) return;
  historyStack.push(current);
  if (historyStack.length > 50) historyStack.shift();
  routeSignal.set(resolved);
  persistNavKey(resolved);
}

export function replaceRoute(
  nameOrLocation: RouteName | RouteLocation,
  query?: Record<string, string>,
): void {
  const input: RouteLocation =
    typeof nameOrLocation === "string" ? { name: nameOrLocation, query } : nameOrLocation;
  const resolved = resolveTarget(input);
  commitRoute(resolved);
}

export function visibleGroupMoreTabs(group: SidebarGroupId): ContainableViewName[] {
  return sidebarContainment()[group].filter((name) => {
    const feature = featureOfView(name);
    return !feature || !isFeatureClosed(feature);
  });
}

export function resolveGroupMoreActiveTab(group: SidebarGroupId): ContainableViewName | null {
  const list = visibleGroupMoreTabs(group);
  if (list.length === 0) return null;
  const requested = currentRoute().query?.tab;
  if (typeof requested === "string" && (list as readonly string[]).includes(requested)) {
    return requested as ContainableViewName;
  }
  return list[0];
}

export function isActiveGroupMoreTab(group: SidebarGroupId, tab: string): boolean {
  const route = currentRoute();
  if (route.name !== `${group}-more`) return false;
  return resolveGroupMoreActiveTab(group) === tab;
}

export function isViewRouteActive(routeName: RouteName, tab?: string): boolean {
  if (currentRoute().name === routeName) return true;
  if (!tab) return false;
  const group = groupOfView(routeName as ContainableViewName);
  if (!group) return false;
  return isActiveGroupMoreTab(group, tab);
}

export function currentActiveView(): RouteName {
  const name = currentRouteName();
  const group = groupMoreIdOf(name);
  if (!group) return name;
  return (resolveGroupMoreActiveTab(group) as RouteName | null) ?? name;
}

export function setRouteQuery(patch: Record<string, string | undefined>): void {
  const current = routeSignal();
  const nextQuery: Record<string, string> = { ...current.query };
  for (const [k, v] of Object.entries(patch)) {
    if (v === undefined) delete nextQuery[k];
    else nextQuery[k] = v;
  }
  const query = Object.keys(nextQuery).length > 0 ? nextQuery : undefined;
  replaceRoute({ name: current.name, params: current.params, query });
}

export function goBack(): boolean {
  const prev = historyStack.pop();
  if (!prev) return false;
  const resolved = resolveTarget(prev);
  if (!commitRoute(resolved)) {
    persistNavKey(resolved);
  }
  return true;
}

export function canGoBack(): boolean {
  return historyStack.length > 0;
}

export function activeNavKey(): RouteName {
  const name = currentRouteName();
  return ROUTE_META[name].navKey ?? name;
}

export function isSubRoute(): boolean {
  return Boolean(ROUTE_META[currentRouteName()].navKey);
}

export function viewLabel(name: string): string {
  return t(`common.nav.${name}` as TranslationKey);
}

export function pageTitle(): string {
  const route = currentRoute();
  const tab = route.query?.tab;
  if (
    groupMoreIdOf(route.name) !== null &&
    typeof tab === "string" &&
    groupOfView(tab as ContainableViewName) !== null
  ) {
    const gid = groupOfView(tab as ContainableViewName) as SidebarGroupId;
    return `${t(`common.sidebarGroup.${gid}`)} · ${viewLabel(tab)}`;
  }
  return viewLabel(route.name);
}

export function resolveRestoredViewName(saved: string | null): RouteName | null {
  if (saved === "scheduled") {
    return resolveRestoredViewName("subscriptions");
  }
  if (saved === "insurers") {
    return resolveRestoredViewName("policies");
  }
  if (!isRouteName(saved)) return null;
  const feature = ROUTE_META[saved].feature;
  if (feature && isFeatureClosed(feature)) {
    notifyFeatureClosedOnce(feature);
    return "dashboard";
  }
  return saved;
}

export function restoreLastView(): void {
  const saved = loadLocal<string | null>(LAST_ROUTE_STORAGE_KEY, null);
  const resolved = resolveRestoredViewName(saved);
  if (resolved) {
    replaceRoute(resolved);
  }
}

export function resetRouter(): void {
  historyStack.length = 0;
  routeSignal.set({ name: "dashboard" });
  notifiedClosedFeatures.clear();
}
