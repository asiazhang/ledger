import { signal } from "nsh";
import { loadLocal, removeLocal, saveLocal } from "./storage";

export const CLOSED_FEATURES_STORAGE_KEY = "closed_features";

export const CLOSABLE_FEATURES = [
  "budget",
  "reports",
  "scheduled",
  "merchants",
  "investments",
  "items",
  "policies",
  "physicalAssets",
  "insurers",
  "pension",
  "savingsGoals",
  "loans",
] as const;

export const NON_CLOSABLE_FEATURES = [
  "dashboard",
  "transactions",
  "accounts",
  "search",
  "ai",
  "settings",
] as const;

export type ClosableFeatureId = (typeof CLOSABLE_FEATURES)[number];

export function isClosableFeature(v: unknown): v is ClosableFeatureId {
  return typeof v === "string" && (CLOSABLE_FEATURES as readonly string[]).includes(v);
}

export function parseClosedFeatures(raw: unknown): ClosableFeatureId[] {
  if (!Array.isArray(raw)) return [];
  const present = new Set<string>();
  for (const item of raw) {
    if (isClosableFeature(item)) present.add(item);
  }
  return CLOSABLE_FEATURES.filter((id) => present.has(id));
}

export const closedFeatures = signal<ClosableFeatureId[]>([]);

export function hydrateFeatureToggles(): void {
  closedFeatures.set(parseClosedFeatures(loadLocal<unknown>(CLOSED_FEATURES_STORAGE_KEY, [])));
}

export function isFeatureClosed(id: unknown): boolean {
  return typeof id === "string" && (closedFeatures() as readonly string[]).includes(id);
}

export function setFeatureClosed(id: unknown, shouldClose: boolean): void {
  if (!isClosableFeature(id)) return;
  const current = closedFeatures();
  if (shouldClose === current.includes(id)) return;
  const present = new Set<ClosableFeatureId>(current);
  if (shouldClose) present.add(id);
  else present.delete(id);
  const next = CLOSABLE_FEATURES.filter((f) => present.has(f));
  closedFeatures.set(next);
  if (next.length === 0) removeLocal(CLOSED_FEATURES_STORAGE_KEY);
  else saveLocal(CLOSED_FEATURES_STORAGE_KEY, next);
}

export function resetFeatureToggles(): void {
  closedFeatures.set([]);
  removeLocal(CLOSED_FEATURES_STORAGE_KEY);
}
