import { signal } from "nsh";
import { ToastManager, type ToastEntry } from "nsh/base";

export type ToastKind = "info" | "success" | "warning" | "error";

export interface ToastItem {
  id: string;
  kind: ToastKind;
  message: string;
}

const DEFAULT_DURATION_MS: Record<ToastKind, number> = {
  info: 3200,
  success: 2800,
  warning: 4500,
  error: 6000,
};

let manager = new ToastManager();
const items = new Map<string, ToastItem>();
const version = signal(0);
const paused = signal(false);

let nextId = 1;
let ticker: number | undefined;

function bump() {
  version.set(version() + 1);
}

function stopTicker() {
  if (ticker !== undefined) {
    clearInterval(ticker);
    ticker = undefined;
  }
}

function syncTicker() {
  if (manager.isEmpty()) {
    stopTicker();
    return;
  }
  if (ticker !== undefined) return;
  ticker = setInterval(() => {
    const advance = manager.advance(paused());
    for (const entry of advance.removed) items.delete(entry.id);
    if (advance.changed) bump();
    if (manager.isEmpty()) stopTicker();
  }, 80);
}

export function visibleToasts(limit = 5): { entry: ToastEntry; item: ToastItem }[] {
  version();
  const entries = manager.visible(limit);
  const list: { entry: ToastEntry; item: ToastItem }[] = [];
  for (const entry of entries) {
    const item = items.get(entry.id);
    if (item) list.push({ entry, item });
  }
  return list;
}

export function toastCount(): number {
  version();
  return manager.len();
}

export function setToastsPaused(next: boolean): void {
  paused.set(next);
}

export function showToast(kind: ToastKind, message: string, durationMs?: number): string {
  const id = `toast-${nextId++}`;
  manager.push(id, { kind, message }, { timeout: durationMs ?? DEFAULT_DURATION_MS[kind] });
  items.set(id, { id, kind, message });
  bump();
  syncTicker();
  return id;
}

export function dismissToast(id: string): void {
  if (manager.dismiss(id)) {
    bump();
    syncTicker();
  }
}

export function dismissNewestToast(): void {
  const list = manager.visible(1);
  const newest = list[list.length - 1];
  if (newest) dismissToast(newest.id);
}

export function clearAllToasts(): void {
  manager.dispose();
  manager = new ToastManager();
  items.clear();
  stopTicker();
  bump();
}

export function toastInfo(message: string, durationMs?: number): string {
  return showToast("info", message, durationMs);
}

export function toastSuccess(message: string, durationMs?: number): string {
  return showToast("success", message, durationMs);
}

export function toastWarning(message: string, durationMs?: number): string {
  return showToast("warning", message, durationMs);
}

export function toastError(message: string, durationMs?: number): string {
  return showToast("error", message, durationMs);
}
