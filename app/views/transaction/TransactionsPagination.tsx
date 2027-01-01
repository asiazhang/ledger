import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { formatCount } from "../../money";
import { TX_PAGE_SIZE_OPTIONS, setTxPageSize, txPage, txPageSize } from "../../state/coreDomain";
import { isMobileTier, showShortcutHints } from "../../state/responsive";

export interface TransactionsPaginationProps {
  total: () => number;
  totalPages: () => number;
}

export function TransactionsPagination(props: TransactionsPaginationProps) {
  return (
    <View class="px-3 py-2 border-t border-border/70 bg-background/50 flex-row flex-wrap items-center justify-between gap-2">
      <View class="flex-row items-center gap-2">
        <Button
          testID="tx-prev-page"
          disabled={txPage() <= 1}
          class={`px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 hover:bg-accent items-center justify-center ${
            isMobileTier() ? "h-8" : "h-7"
          }`}
          onPress={() => {
            txPage.set(Math.max(1, txPage() - 1));
          }}
        >
          <Text class="text-[11px] text-foreground whitespace-nowrap">
            {showShortcutHints() ? "上一页 [" : "上一页"}
          </Text>
        </Button>
        <Text
          testID="tx-page-indicator"
          class="text-[11px] text-foreground min-w-[76px] text-center"
        >
          第 {txPage()} / {props.totalPages()} 页
        </Text>
        <Button
          testID="tx-next-page"
          disabled={txPage() >= props.totalPages()}
          class={`px-3 rounded-[6px] border border-border bg-card disabled:opacity-40 hover:bg-accent items-center justify-center ${
            isMobileTier() ? "h-8" : "h-7"
          }`}
          onPress={() => {
            txPage.set(Math.min(props.totalPages(), txPage() + 1));
          }}
        >
          <Text class="text-[11px] text-foreground whitespace-nowrap">
            {showShortcutHints() ? "下一页 ]" : "下一页"}
          </Text>
        </Button>
        <Text testID="tx-total-indicator" class="text-[11px] text-muted-foreground">
          共 {formatCount(props.total())} 笔
        </Text>
      </View>

      <If when={!isMobileTier()}>
        <View class="flex-row items-center gap-1.5">
          {TX_PAGE_SIZE_OPTIONS.map((sz) => (
            <Button
              testID={`tx-page-size-${sz}`}
              class={`h-6 px-2 rounded-[5px] border items-center justify-center ${
                txPageSize() === sz
                  ? "border-primary/50 bg-primary/12"
                  : "border-border bg-card hover:bg-accent"
              }`}
              onPress={() => {
                setTxPageSize(sz);
                txPage.set(1);
              }}
            >
              <Text
                class={`text-[11px] whitespace-nowrap ${
                  txPageSize() === sz ? "text-primary font-medium" : "text-muted-foreground"
                }`}
              >
                {sz}/页
              </Text>
            </Button>
          ))}
        </View>
      </If>
    </View>
  );
}
