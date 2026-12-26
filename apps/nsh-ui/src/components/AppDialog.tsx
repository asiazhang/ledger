import { cleanup, effect } from "nsh";
import { Dialog } from "nsh/base";
import { createOverlayToken } from "../../overlayRegistry";

export interface AppDialogProps {
  name: string;
  open: () => boolean;
  onOpenChange: (open: boolean) => void;
  closeOnEscape?: boolean;
  backdropClass?: string;
  class?: string;
  testID?: string;
  children: any;
}

export function AppDialog(props: AppDialogProps) {
  const overlayName = `dialog:${props.name}`;
  const overlay = createOverlayToken(overlayName, () => {
    if (!props.open()) return false;
    props.onOpenChange(false);
    return true;
  });

  effect(() => {
    overlay.set(props.open());
  });
  cleanup(() => overlay.set(false));

  return (
    <Dialog
      testID={props.testID}
      open={props.open()}
      onOpenChange={(e: { open: boolean }) => {
        props.onOpenChange(Boolean(e.open));
      }}
      closeOnEscape={props.closeOnEscape ?? true}
      backdropClass={props.backdropClass ?? "bg-black/45"}
      class={props.class ?? "items-center justify-center"}
    >
      {props.children}
    </Dialog>
  );
}
