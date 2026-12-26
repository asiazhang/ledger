import { cleanup, effect } from "nsh";
import { createOverlayToken, type OverlayCloseRequest } from "../../overlayRegistry";

export function useOverlay(name: string, open: () => boolean, requestClose: OverlayCloseRequest) {
  const overlay = createOverlayToken(name, requestClose);
  effect(() => {
    overlay.set(open());
  });
  cleanup(() => overlay.set(false));
}
