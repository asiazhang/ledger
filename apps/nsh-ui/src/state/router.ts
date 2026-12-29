import { signal } from "nsh";
import { t } from "../i18n";
import { isClosableFeature, isFeatureClosed, type ClosableFeatureId } from "./featureToggles";
import {
  groupOfView,
  isViewContained,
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
  | "cross-book-summary"
  | "scheduled"
  | "savingsGoals"
  | "pension"
  | "pensionSetup"
  | "items"
  | "policies"
  | "merchants"
  | "loans"
  | "loanDetail"
  | "physicalAssets"
  | "insurers"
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
  "cross-book-summary": { feature: "investments", navKey: "investments" },
  scheduled: { feature: "scheduled" },
  savingsGoals: { feature: "savingsGoals", containmentGroup: "assets" },
  pension: { feature: "pension" },
  pensionSetup: { feature: "pension", navKey: "pension" },
  items: { feature: "items" },
  policies: { feature: "policies", containmentGroup: "assets" },
  merchants: { feature: "merchants" },
  loans: { feature: "loans", containmentGroup: "assets" },
  loanDetail: { feature: "loans", navKey: "loans" },
  physicalAssets: { feature: "physicalAssets" },
  insurers: { feature: "insurers", containmentGroup: "assets" },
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

function resolveTarget(target: RouteLocation): RouteLocation {
  const rawName = target.name as string;
  if (rawName === "subscriptions") {
    return resolveTarget({ name: "scheduled", query: { ...target.query, tab: "subscriptions" } });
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
    if (typeof tab === "string" && isClosableFeature(tab) && isFeatureClosed(tab)) {
      const nextQuery: Record<string, string> = { ...target.query };
      delete nextQuery.tab;
      if (tab === "scheduled" && typeof target.query?.scheduledTab === "string") {
        nextQuery.tab = target.query.scheduledTab;
      }
      return resolveTarget({ name: tab as RouteName, query: nextQuery });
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

export const currentRoute = signal<RouteLocation>(initialRoute);
const historyStack: RouteLocation[] = [];

function persistNavKey(route: RouteLocation): void {
  const navKey = ROUTE_META[route.name].navKey ?? route.name;
  saveLocal(LAST_ROUTE_STORAGE_KEY, navKey);
}

export function navigate(
  nameOrLocation: RouteName | RouteLocation,
  query?: Record<string, string>,
): void {
  const input: RouteLocation =
    typeof nameOrLocation === "string" ? { name: nameOrLocation, query } : nameOrLocation;
  const resolved = resolveTarget(input);
  const current = currentRoute();
  const sameName = current.name === resolved.name;
  const sameQuery = JSON.stringify(current.query ?? {}) === JSON.stringify(resolved.query ?? {});
  const sameParams = JSON.stringify(current.params ?? {}) === JSON.stringify(resolved.params ?? {});
  if (sameName && sameQuery && sameParams) return;
  historyStack.push(current);
  if (historyStack.length > 50) historyStack.shift();
  currentRoute.set(resolved);
  persistNavKey(resolved);
}

export function replaceRoute(
  nameOrLocation: RouteName | RouteLocation,
  query?: Record<string, string>,
): void {
  const input: RouteLocation =
    typeof nameOrLocation === "string" ? { name: nameOrLocation, query } : nameOrLocation;
  const resolved = resolveTarget(input);
  currentRoute.set(resolved);
  persistNavKey(resolved);
}

export function goBack(): boolean {
  const prev = historyStack.pop();
  if (!prev) return false;
  currentRoute.set(resolveTarget(prev));
  persistNavKey(currentRoute());
  return true;
}

export function canGoBack(): boolean {
  return historyStack.length > 0;
}

export function activeNavKey(): RouteName {
  const route = currentRoute();
  return ROUTE_META[route.name].navKey ?? route.name;
}

export function isSubRoute(): boolean {
  return Boolean(ROUTE_META[currentRoute().name].navKey);
}

export function viewLabel(name: string): string {
  return t(`common.nav.${name}`);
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
  if (!isRouteName(saved)) return null;
  if (isFeatureClosed(saved)) {
    notifyFeatureClosedOnce(saved);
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
  currentRoute.set({ name: "dashboard" });
  notifiedClosedFeatures.clear();
}
