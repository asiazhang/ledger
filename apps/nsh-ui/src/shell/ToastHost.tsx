import { Overlay, Text, View, windowSize } from "nsh";
import { Button, Toast, ToastStack } from "nsh/base";
import { keyboardBottomOffset } from "../state/responsive";
import {
  dismissNewestToast,
  dismissToast,
  setToastsPaused,
  visibleToasts,
  type ToastKind,
} from "../state/toast";

const TOAST_KIND_STYLES: Record<ToastKind, { card: string; dot: string }> = {
  info: { card: "border-border bg-popover", dot: "bg-info" },
  success: { card: "border-success/50 bg-card", dot: "bg-success" },
  warning: { card: "border-warning/60 bg-card", dot: "bg-warning" },
  error: { card: "border-destructive/60 bg-card", dot: "bg-destructive" },
};

export function ToastHost() {
  return (
    <If when={visibleToasts().length > 0}>
      <Overlay
        class="fixed right-4 z-50 pointer-events-box-none"
        style={{
          bottom: keyboardBottomOffset(16),
          width: Math.min(340, Math.max(240, windowSize().width - 32)),
        }}
      >
        <ToastStack
          placement="bottomRight"
          class="w-full gap-2"
          onExpandedChange={(e) => {
            setToastsPaused(e.expanded);
          }}
          onCancel={() => {
            dismissNewestToast();
          }}
        >
          <Each of={visibleToasts()} key={(row) => row.entry.id}>
            {(row) => (
              <Toast
                testID={`toast-${row().item.kind}`}
                transitionStatus={row().entry.status}
                class={`w-full flex-row items-center gap-2.5 rounded-[10px] border px-3.5 py-2.5 shadow-lg ${TOAST_KIND_STYLES[row().item.kind].card}`}
                onDismissRequest={() => {
                  dismissToast(row().item.id);
                }}
              >
                <View
                  class={`w-2 h-2 rounded-full shrink-0 ${TOAST_KIND_STYLES[row().item.kind].dot}`}
                />
                <Text class="flex-1 text-[13px] leading-[1.4] text-foreground">
                  {row().item.message}
                </Text>
                <Button
                  testID={`toast-dismiss-${row().item.id}`}
                  class="px-1.5 h-6 items-center justify-center rounded-[6px] hover:bg-accent"
                  onPress={() => {
                    dismissToast(row().item.id);
                  }}
                >
                  <Text class="text-[12px] text-muted-foreground">×</Text>
                </Button>
              </Toast>
            )}
          </Each>
        </ToastStack>
      </Overlay>
    </If>
  );
}
