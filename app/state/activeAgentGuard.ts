import { signal } from "nsh";
import { LedgerAgent } from "../api";
import type { ActiveAgentWork, Book } from "../types";

export const EMPTY_AGENT_WORK: ActiveAgentWork = {
  active_sessions: 0,
  pending_approvals: 0,
  has_work: false,
};

function normalizeWork(raw: unknown): ActiveAgentWork {
  if (!raw || typeof raw !== "object") return EMPTY_AGENT_WORK;
  const obj = raw as Partial<ActiveAgentWork>;
  const activeSessions = typeof obj.active_sessions === "number" ? obj.active_sessions : 0;
  const pendingApprovals = typeof obj.pending_approvals === "number" ? obj.pending_approvals : 0;
  const hasWork = Boolean(obj.has_work) || activeSessions > 0 || pendingApprovals > 0;
  return {
    active_sessions: activeSessions,
    pending_approvals: pendingApprovals,
    has_work: hasWork,
  };
}

export function checkActiveAgentWorkRaw(): ActiveAgentWork | Promise<ActiveAgentWork> {
  try {
    const fn = (LedgerAgent as { hasActiveAgentWork?: () => unknown } | undefined)
      ?.hasActiveAgentWork;
    if (typeof fn !== "function") return EMPTY_AGENT_WORK;
    const res = fn();
    if (res && typeof (res as Promise<unknown>).then === "function") {
      return (res as Promise<unknown>).then(normalizeWork).catch(() => EMPTY_AGENT_WORK);
    }
    return normalizeWork(res);
  } catch {
    return EMPTY_AGENT_WORK;
  }
}

export async function checkHasActiveAgentWork(): Promise<ActiveAgentWork> {
  const result = checkActiveAgentWorkRaw();
  if (result instanceof Promise) return result;
  return result;
}

export const bookSwitchAgentConfirmOpen = signal(false);
export const bookSwitchAgentTarget = signal<Book | null>(null);
export const bookSwitchAgentWork = signal<ActiveAgentWork>(EMPTY_AGENT_WORK);

let bookSwitchConfirmResolver: ((accepted: boolean) => void) | null = null;

export function settleBookSwitchAgentConfirm(accepted: boolean): void {
  bookSwitchAgentConfirmOpen.set(false);
  bookSwitchAgentTarget.set(null);
  const resolver = bookSwitchConfirmResolver;
  bookSwitchConfirmResolver = null;
  resolver?.(accepted);
}

export function requestBookSwitchAgentConfirm(book: Book, work: ActiveAgentWork): Promise<boolean> {
  if (bookSwitchConfirmResolver) return Promise.resolve(false);
  bookSwitchAgentTarget.set(book);
  bookSwitchAgentWork.set(work);
  bookSwitchAgentConfirmOpen.set(true);
  return new Promise<boolean>((resolve) => {
    bookSwitchConfirmResolver = resolve;
  });
}

export function resetActiveAgentGuard(): void {
  bookSwitchAgentConfirmOpen.set(false);
  bookSwitchAgentTarget.set(null);
  bookSwitchAgentWork.set(EMPTY_AGENT_WORK);
  bookSwitchConfirmResolver = null;
}
