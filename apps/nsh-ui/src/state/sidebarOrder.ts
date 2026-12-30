import { signal } from "nsh";
import { t } from "nsh/i18n";
import { loadLocal, removeLocal, saveLocal } from "./storage";

export const SIDEBAR_ORDER_STORAGE_KEY = "sidebar_group_orders";
export const SIDEBAR_CONTAINMENT_STORAGE_KEY = "sidebar_containment_lists";

export const SIDEBAR_GROUPS = [
  { id: "bookkeeping", views: ["transactions", "accounts", "budget"] },
  { id: "assets", views: ["investments", "savingsGoals", "pension"] },
  { id: "insights", views: ["reports", "search"] },
] as const;

export const GROUP_MAIN_LIMIT = 3;

export type SidebarGroupId = (typeof SIDEBAR_GROUPS)[number]["id"];

export const FIRST_VIEW = "dashboard";
export const PENULTIMATE_VIEW = "ai";
export const LAST_VIEW = "settings";

export const DEFAULT_VIEW_ORDER = [
  FIRST_VIEW,
  ...SIDEBAR_GROUPS.flatMap((g) => g.views),
  PENULTIMATE_VIEW,
  LAST_VIEW,
] as const;

export type ViewName = (typeof DEFAULT_VIEW_ORDER)[number];

export const ARRANGEABLE_VIEWS = SIDEBAR_GROUPS.flatMap((g) => [...g.views]);

export const GROUP_CONTAINMENT_SEEDS = {
  bookkeeping: ["subscriptions", "installments", "transfers", "loans", "merchants"],
  assets: ["items", "policies", "physicalAssets", "insurers"],
  insights: [],
} as const satisfies Record<SidebarGroupId, readonly string[]>;

export type ContainableViewName =
  | (typeof GROUP_CONTAINMENT_SEEDS)[SidebarGroupId][number]
  | (typeof ARRANGEABLE_VIEWS)[number];

export type AnyViewName = ViewName | ContainableViewName;

export type SidebarGroupOrders = Readonly<Record<SidebarGroupId, readonly ContainableViewName[]>>;
export type SidebarContainmentLists = Readonly<
  Record<SidebarGroupId, readonly ContainableViewName[]>
>;

export type SidebarSortAction = "up" | "down" | "top" | "bottom";

export function isArrangeableView(v: unknown): v is ViewName {
  return typeof v === "string" && (ARRANGEABLE_VIEWS as readonly string[]).includes(v);
}

export function groupOfView(name: AnyViewName): SidebarGroupId | null {
  for (const g of SIDEBAR_GROUPS) {
    if ((g.views as readonly string[]).includes(name)) return g.id;
  }
  for (const g of SIDEBAR_GROUPS) {
    if ((GROUP_CONTAINMENT_SEEDS[g.id] as readonly string[]).includes(name)) return g.id;
  }
  return null;
}

export function defaultGroupOrders(): Record<SidebarGroupId, ContainableViewName[]> {
  const result = {} as Record<SidebarGroupId, ContainableViewName[]>;
  for (const g of SIDEBAR_GROUPS) result[g.id] = [...g.views];
  return result;
}

export function defaultContainmentLists(): Record<SidebarGroupId, ContainableViewName[]> {
  const result = {} as Record<SidebarGroupId, ContainableViewName[]>;
  for (const g of SIDEBAR_GROUPS) result[g.id] = [...GROUP_CONTAINMENT_SEEDS[g.id]];
  return result;
}

export function parseGroupOrders(
  raw: unknown,
  contained: Readonly<Record<SidebarGroupId, readonly string[]>> = defaultContainmentLists(),
): Record<SidebarGroupId, ContainableViewName[]> {
  const result = defaultGroupOrders();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return result;
  const rec = raw as Record<string, unknown>;
  for (const g of SIDEBAR_GROUPS) {
    const excluded = contained[g.id] ?? [];
    const members = [
      ...(g.views as readonly string[]),
      ...(GROUP_CONTAINMENT_SEEDS[g.id] as readonly string[]),
    ].filter((v) => !excluded.includes(v));
    const kept: ContainableViewName[] = [];
    const seen = new Set<string>();
    if (Array.isArray(rec[g.id])) {
      for (const item of rec[g.id] as unknown[]) {
        if (typeof item !== "string" || !members.includes(item) || seen.has(item)) continue;
        seen.add(item);
        kept.push(item as ContainableViewName);
      }
    }
    for (const name of members) {
      if (!seen.has(name)) kept.push(name as ContainableViewName);
    }
    result[g.id] = kept.slice(0, GROUP_MAIN_LIMIT);
  }
  return result;
}

export function parseContainmentLists(
  raw: unknown,
  rawOrders: unknown = null,
): Record<SidebarGroupId, ContainableViewName[]> {
  const result = defaultContainmentLists();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return result;
  const rec = raw as Record<string, unknown>;
  const orderRec =
    typeof rawOrders === "object" && rawOrders !== null && !Array.isArray(rawOrders)
      ? (rawOrders as Record<string, unknown>)
      : null;
  for (const g of SIDEBAR_GROUPS) {
    const legal = [...GROUP_CONTAINMENT_SEEDS[g.id], ...(g.views as readonly string[])];
    const kept: ContainableViewName[] = [];
    const seen = new Set<string>();
    const rawArr = Array.isArray(rec[g.id]) ? (rec[g.id] as unknown[]) : null;
    if (rawArr) {
      for (const item of rawArr) {
        if (typeof item !== "string" || !legal.includes(item) || seen.has(item)) continue;
        seen.add(item);
        kept.push(item as ContainableViewName);
      }
    }
    const orderArr =
      orderRec && Array.isArray(orderRec[g.id]) ? (orderRec[g.id] as unknown[]) : null;
    for (const name of GROUP_CONTAINMENT_SEEDS[g.id]) {
      if (seen.has(name)) continue;
      if (rawArr && orderArr?.includes(name)) continue;
      seen.add(name);
      kept.push(name as ContainableViewName);
    }
    const uncontained: ContainableViewName[] = [];
    const uncontainedSeen = new Set<string>();
    if (orderArr) {
      for (const item of orderArr) {
        if (
          typeof item !== "string" ||
          !legal.includes(item) ||
          seen.has(item) ||
          uncontainedSeen.has(item)
        ) {
          continue;
        }
        uncontainedSeen.add(item);
        uncontained.push(item as ContainableViewName);
      }
    }
    for (const name of [...(g.views as readonly string[]), ...GROUP_CONTAINMENT_SEEDS[g.id]]) {
      if (seen.has(name) || uncontainedSeen.has(name)) continue;
      uncontainedSeen.add(name);
      uncontained.push(name as ContainableViewName);
    }
    for (const overflow of uncontained.slice(GROUP_MAIN_LIMIT)) {
      kept.push(overflow);
    }
    result[g.id] = kept;
  }
  return result;
}

export function moveIntoContainment(
  lists: SidebarContainmentLists,
  gid: SidebarGroupId,
  name: ContainableViewName,
): SidebarContainmentLists {
  const list = lists[gid];
  if (list.includes(name)) return lists;
  return { ...lists, [gid]: [...list, name] };
}

export function moveBackToSidebar(
  lists: SidebarContainmentLists,
  gid: SidebarGroupId,
  name: ContainableViewName,
): SidebarContainmentLists {
  const list = lists[gid];
  if (!list.includes(name)) return lists;
  return { ...lists, [gid]: list.filter((v) => v !== name) };
}

export function isGroupFull(order: readonly ContainableViewName[]): boolean {
  return order.length >= GROUP_MAIN_LIMIT;
}

export function moveArrangeable(
  order: readonly ContainableViewName[],
  name: AnyViewName,
  action: SidebarSortAction,
): ContainableViewName[] {
  const index = (order as readonly string[]).indexOf(name);
  if (index === -1) return [...order];
  const last = order.length - 1;
  const target =
    action === "up" ? index - 1 : action === "down" ? index + 1 : action === "top" ? 0 : last;
  if (target < 0 || target > last || target === index) return [...order];
  const next = [...order];
  next.splice(index, 1);
  next.splice(target, 0, name as ContainableViewName);
  return next;
}

export function isSidebarSortAction(v: string): v is SidebarSortAction {
  return v === "up" || v === "down" || v === "top" || v === "bottom";
}

export const sidebarContainment = signal<SidebarContainmentLists>(defaultContainmentLists());
export const sidebarGroupOrders =
  signal<Record<SidebarGroupId, ContainableViewName[]>>(defaultGroupOrders());

export function sidebarGroups(): readonly {
  id: SidebarGroupId;
  views: readonly ContainableViewName[];
}[] {
  const orders = sidebarGroupOrders();
  return SIDEBAR_GROUPS.map((g) => ({ id: g.id, views: orders[g.id] }));
}

export function isSidebarMember(v: unknown): v is ContainableViewName {
  if (typeof v !== "string") return false;
  const orders = sidebarGroupOrders();
  return SIDEBAR_GROUPS.some((g) => (orders[g.id] as readonly string[]).includes(v));
}

export function isViewContained(name: ContainableViewName): boolean {
  const lists = sidebarContainment();
  return SIDEBAR_GROUPS.some((g) => (lists[g.id] as readonly string[]).includes(name));
}

export function hydrateSidebarOrder(): void {
  const rawOrder = loadLocal<unknown>(SIDEBAR_ORDER_STORAGE_KEY, null);
  const rawContainment = loadLocal<unknown>(SIDEBAR_CONTAINMENT_STORAGE_KEY, null);
  const parsedContainment = parseContainmentLists(rawContainment, rawOrder);
  sidebarContainment.set(parsedContainment);
  sidebarGroupOrders.set(parseGroupOrders(rawOrder, parsedContainment));
}

export function applyMoveIntoMore(name: AnyViewName): void {
  const gid = groupOfView(name);
  if (!gid) return;
  const orders = sidebarGroupOrders();
  const prev = orders[gid];
  if (!(prev as readonly string[]).includes(name)) return;
  const nextOrders = { ...orders, [gid]: prev.filter((v) => v !== name) };
  const nextLists = moveIntoContainment(sidebarContainment(), gid, name as ContainableViewName);
  sidebarGroupOrders.set(nextOrders);
  sidebarContainment.set(nextLists);
  saveLocal(SIDEBAR_ORDER_STORAGE_KEY, nextOrders);
  saveLocal(SIDEBAR_CONTAINMENT_STORAGE_KEY, nextLists);
}

export function applyMoveBackToSidebar(name: AnyViewName): void {
  const gid = groupOfView(name);
  if (!gid) return;
  const lists = sidebarContainment();
  const list = lists[gid];
  if (!(list as readonly string[]).includes(name)) return;
  const orders = sidebarGroupOrders();
  const order = orders[gid];
  if (isGroupFull(order)) return;
  const member = name as ContainableViewName;
  const nextLists = moveBackToSidebar(lists, gid, member);
  const nextOrders = { ...orders, [gid]: [...order, member] };
  sidebarContainment.set(nextLists);
  sidebarGroupOrders.set(nextOrders);
  saveLocal(SIDEBAR_CONTAINMENT_STORAGE_KEY, nextLists);
  saveLocal(SIDEBAR_ORDER_STORAGE_KEY, nextOrders);
}

export function applySidebarSort(name: AnyViewName, action: SidebarSortAction): void {
  const gid = groupOfView(name);
  if (!gid) return;
  const orders = sidebarGroupOrders();
  const prev = orders[gid];
  const next = moveArrangeable(prev, name, action);
  if (prev.every((v, i) => v === next[i])) return;
  const nextOrders = { ...orders, [gid]: next };
  sidebarGroupOrders.set(nextOrders);
  saveLocal(SIDEBAR_ORDER_STORAGE_KEY, nextOrders);
}

export function resetSidebarOrder(): void {
  removeLocal(SIDEBAR_ORDER_STORAGE_KEY);
  removeLocal(SIDEBAR_CONTAINMENT_STORAGE_KEY);
  sidebarGroupOrders.set(defaultGroupOrders());
  sidebarContainment.set(defaultContainmentLists());
}

export function sortMenuLabels(name: ContainableViewName, order: readonly ContainableViewName[]) {
  const index = order.indexOf(name);
  const atTop = index <= 0;
  const atBottom = index === order.length - 1;
  return {
    atTop,
    atBottom,
    up: t("common.sidebarSort.up"),
    down: t("common.sidebarSort.down"),
    top: t("common.sidebarSort.top"),
    bottom: t("common.sidebarSort.bottom"),
    intoMore: t("common.sidebarContainment.intoMore"),
    reset: t("common.sidebarSort.reset"),
  };
}
