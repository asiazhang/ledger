import { signal } from "nsh";

export type OverlayCloseRequest = () => boolean;

interface OverlayToken {
  readonly name: string;
  open: boolean;
  readonly requestClose: OverlayCloseRequest | null;
}

const stack: OverlayToken[] = [];
const version = signal(0);
let bumpScheduled = false;

function bump() {
  if (bumpScheduled) return;
  bumpScheduled = true;
  queueMicrotask(() => {
    bumpScheduled = false;
    version.set(version() + 1);
  });
}

export interface OverlayTokenHandle {
  readonly name: string;
  set(open: boolean): void;
}

export function createOverlayToken(
  name: string,
  requestClose?: OverlayCloseRequest,
): OverlayTokenHandle {
  const token: OverlayToken = { name, open: false, requestClose: requestClose ?? null };
  return {
    name,
    set(next: boolean) {
      if (token.open === next) return;
      token.open = next;
      if (next) {
        stack.push(token);
      } else {
        const idx = stack.indexOf(token);
        if (idx >= 0) stack.splice(idx, 1);
      }
      bump();
    },
  };
}

export function hasOpenOverlay(): boolean {
  version();
  return stack.length > 0;
}

export function openOverlayNames(): string[] {
  version();
  return stack.map((t) => t.name);
}

export function closeTopOverlay(): boolean {
  const top = stack[stack.length - 1];
  if (!top || !top.requestClose) return false;
  return top.requestClose();
}

export function closeTopOverlayExcluding(excludedName: string): boolean {
  for (let i = stack.length - 1; i >= 0; i--) {
    const token = stack[i];
    if (token.name === excludedName) continue;
    if (!token.requestClose) return false;
    return token.requestClose();
  }
  return false;
}

export function resetOverlays(): void {
  if (stack.length === 0) return;
  for (const t of stack) t.open = false;
  stack.length = 0;
  bump();
}
