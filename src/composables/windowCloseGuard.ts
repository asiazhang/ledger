import { api } from "@ledger/api";
import { hasDirtyForm } from "@ledger/ui-kit/dirtyFormRegistry";

export const WINDOW_CLOSE_REQUESTED_EVENT = "window:close-requested";
export const WINDOW_CLOSE_CONFIRMED_COMMAND = "confirm_window_close";

export type WindowCloseConfirmer = () => Promise<boolean>;

let confirmer: WindowCloseConfirmer | null = null;

export function registerWindowCloseConfirmer(next: WindowCloseConfirmer): () => void {
  confirmer = next;
  return () => {
    if (confirmer === next) confirmer = null;
  };
}

export async function handleWindowCloseRequested(): Promise<boolean> {
  if (hasDirtyForm()) {
    if (!confirmer) return false;
    if (!(await confirmer())) return false;
  }
  await api.confirmWindowClose();
  return true;
}
