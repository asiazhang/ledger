import { cleanup, effect } from "nsh";
import { Popover } from "nsh/base";
import { createOverlayToken } from "../../overlayRegistry";

export interface AppPopoverProps {
  name: string;
  open: () => boolean;
  onOpenChange: (open: boolean) => void;
  trigger: any;
  placement?: "top" | "bottom" | "left" | "right";
  align?: "start" | "center" | "end";
  offset?: number;
  closeOnEscape?: boolean;
  closeOnPressOutside?: boolean;
  popupClass?: string;
  testID?: string;
  children: any;
}

export function AppPopover(props: AppPopoverProps) {
  const overlayName = `popover:${props.name}`;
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
    <Popover
      testID={props.testID}
      open={props.open()}
      onOpenChange={(e: { open: boolean }) => {
        props.onOpenChange(Boolean(e.open));
      }}
      placement={props.placement ?? "bottom"}
      align={props.align ?? "start"}
      offset={props.offset ?? 6}
      closeOnEscape={props.closeOnEscape ?? true}
      closeOnPressOutside={props.closeOnPressOutside ?? true}
      popupClass={
        props.popupClass ?? "rounded-[10px] border border-border bg-popover shadow-2xl p-2.5"
      }
      trigger={props.trigger}
    >
      {props.children}
    </Popover>
  );
}
