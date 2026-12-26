import { Dialog } from "nsh/base";
import { useOverlay } from "./useOverlay";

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
  useOverlay(`dialog:${props.name}`, props.open, () => {
    if (!props.open()) return false;
    props.onOpenChange(false);
    return true;
  });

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
