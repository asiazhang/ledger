import { BackHandler, isAvailable as isMobileAvailable } from "nsh/mobile";
import { closeTopOverlay, hasOpenOverlay } from "../../overlayRegistry";
import { canGoBack, goBack } from "./router";

export function handleSystemBack(isInteractive: () => boolean): boolean {
  if (hasOpenOverlay()) {
    return closeTopOverlay();
  }
  if (isInteractive() && canGoBack()) {
    return goBack();
  }
  return false;
}

export function setupMobileBackHandler(isInteractive: () => boolean): () => void {
  if (!isMobileAvailable) return () => {};
  return BackHandler.on("press", () => handleSystemBack(isInteractive));
}
