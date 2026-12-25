import { nextTick } from "vue";
import { useDialog } from "naive-ui";
import type { DialogOptions, DialogReactive } from "naive-ui";
import { createOverlayToken } from "@ledger/ui-kit/overlayRegistry";
import type { OverlayCloseRequest } from "@ledger/ui-kit/overlayRegistry";

export function useAppDialog() {
  let dialog: ReturnType<typeof useDialog>;
  try {
    dialog = useDialog();
  } catch {
    const stub = (options: DialogOptions) => {
      options.onClose?.();
      return { destroy() {} } as unknown as DialogReactive;
    };
    dialog = {
      info: stub,
      success: stub,
      warning: stub,
      error: stub,
      destroyAll: () => {},
    } as unknown as ReturnType<typeof useDialog>;
  }

  function open(
    method: "info" | "success" | "warning" | "error",
    options: DialogOptions,
  ): DialogReactive {
    let instance: DialogReactive | null = null;
    let cleaned = false;
    const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    function cleanup(): void {
      if (cleaned) return;
      cleaned = true;
      document.removeEventListener("keydown", onKeyDown, true);
      overlay.set(false);
      instance = null;
      if (trigger && document.contains(trigger)) {
        void nextTick(() => trigger.focus({ preventScroll: true }));
      }
    }

    const requestClose: OverlayCloseRequest = () => {
      instance?.destroy();
      cleanup();
      return true;
    };
    const overlay = createOverlayToken("dialog", requestClose);

    function onKeyDown(e: KeyboardEvent): void {
      if (e.key !== "Escape" || !instance) return;
      e.preventDefault();
      e.stopPropagation();
      requestClose();
    }

    document.addEventListener("keydown", onKeyDown, true);
    overlay.set(true);
    const { onAfterLeave, onPositiveClick, onNegativeClick, onClose } = options;
    function wrapClick(handler: ((e: MouseEvent) => unknown) | undefined) {
      return (e: MouseEvent) => {
        const result = handler?.(e);
        if (result !== false && !(result instanceof Promise)) {
          cleanup();
        }
        return result;
      };
    }
    function wrapClose(handler: (() => unknown) | undefined) {
      return () => {
        const result = handler?.();
        if (result !== false && !(result instanceof Promise)) {
          cleanup();
        }
        return result;
      };
    }
    instance = dialog[method]({
      ...options,
      closable: options.closable ?? options.negativeText === undefined,
      onPositiveClick: wrapClick(onPositiveClick),
      onNegativeClick: wrapClick(onNegativeClick),
      onClose: wrapClose(onClose),
      onAfterLeave: () => {
        cleanup();
        onAfterLeave?.();
      },
    });

    return instance;
  }

  return {
    info: (options: DialogOptions) => open("info", options),
    success: (options: DialogOptions) => open("success", options),
    warning: (options: DialogOptions) => open("warning", options),
    error: (options: DialogOptions) => open("error", options),
    destroyAll: () => dialog.destroyAll(),
  };
}
