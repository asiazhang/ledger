import { signal, Text, View } from "nsh";
import { Button, Menu, MenuItem } from "nsh/base";

export interface RowMoreMenuItem {
  testID: string;
  label: string;
  disabled?: boolean;
  danger?: boolean;
  separatorBefore?: boolean;
  hint?: string;
  onSelect: () => void;
}

export interface RowMoreMenuProps {
  open?: () => boolean;
  onOpenChange?: (open: boolean) => void;
  triggerTestID?: string;
  accessibilityLabel: string;
  popupTestID?: string;
  popupClass?: string;
  items: () => readonly RowMoreMenuItem[];
  triggerClass?: string;
}

export function RowMoreMenu(props: RowMoreMenuProps) {
  const internalOpen = signal(false);
  const isOpen = () => (props.open ? props.open() : internalOpen());
  const setOpen = (next: boolean) => {
    if (props.onOpenChange) {
      props.onOpenChange(next);
    } else {
      internalOpen.set(next);
    }
  };

  return (
    <Menu
      open={isOpen()}
      presentation="popover"
      placement="bottom"
      align="end"
      offset={4}
      popupClass={
        props.popupClass ??
        "rounded-[10px] border border-border bg-popover shadow-2xl p-1 min-w-[144px]"
      }
      onOpenChange={(e) => {
        setOpen(Boolean(e.open));
      }}
      trigger={
        <Button
          testID={props.triggerTestID}
          accessibilityLabel={props.accessibilityLabel}
          class={
            props.triggerClass ??
            "w-7 h-7 rounded-[6px] items-center justify-center hover:bg-accent"
          }
        >
          <Text class="text-[14px] leading-[1] text-muted-foreground">⋯</Text>
        </Button>
      }
    >
      <View testID={props.popupTestID} class="gap-0.5">
        {() =>
          props.items().map((item) => (
            <>
              <If when={Boolean(item.separatorBefore)}>
                <View class="h-[1px] bg-border/70 my-0.5" />
              </If>
              <MenuItem
                testID={item.testID}
                disabled={item.disabled}
                accessibilityLabel={item.hint ?? item.label}
                class={`rounded-[6px] px-3 justify-center py-2 ${
                  item.disabled
                    ? "opacity-55"
                    : item.danger
                      ? "hover:bg-destructive/12 focus:bg-destructive/12 active:bg-destructive/12"
                      : "hover:bg-accent focus:bg-accent active:bg-accent"
                }`}
                onSelect={() => {
                  if (!item.disabled) item.onSelect();
                }}
              >
                <Text
                  class={`text-[12px] ${
                    item.disabled
                      ? "text-muted-foreground"
                      : item.danger
                        ? "text-destructive"
                        : "text-foreground"
                  }`}
                >
                  {item.label}
                </Text>
              </MenuItem>
            </>
          ))
        }
      </View>
    </Menu>
  );
}
