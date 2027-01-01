import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { ActionIcon } from "../../components";
import { t } from "nsh/i18n";

export interface TransactionsBatchBarProps {
  selectedCount: () => number;
  onToggleSelectAll: () => void;
  onRequestDelete: () => void;
  onClearSelection: () => void;
  onExitBatchMode: () => void;
}

export function TransactionsBatchBar(props: TransactionsBatchBarProps) {
  return (
    <View
      testID="tx-batch-bar"
      class="rounded-[8px] border border-warning/40 bg-warning/10 px-3 py-1.5 flex-row items-center justify-between gap-2"
    >
      <View class="flex-row items-center gap-2">
        <Button
          testID="tx-batch-select-all"
          class="h-7 px-2 rounded-[5px] border border-border bg-card hover:bg-accent items-center justify-center"
          onPress={props.onToggleSelectAll}
        >
          <Text class="text-[11px] text-foreground whitespace-nowrap">本页全选/取消</Text>
        </Button>
        <Text testID="tx-batch-selected-count" class="text-[12px] text-foreground">
          {t("transactions.batchDelete.selected", { n: props.selectedCount() })}
        </Text>
      </View>
      <View class="flex-row items-center gap-2">
        <Button
          testID="tx-batch-delete-btn"
          disabled={props.selectedCount() === 0}
          class="h-7 px-2.5 rounded-[5px] bg-destructive flex-row items-center justify-center gap-1 disabled:opacity-40"
          onPress={props.onRequestDelete}
        >
          <ActionIcon name="trash" tone="onDanger" size={12} />
          <Text class="text-[11px] font-medium text-destructive-foreground whitespace-nowrap">
            {t("transactions.batchDelete.deleteButton")}
          </Text>
        </Button>
        <Button
          class="h-7 px-2 rounded-[5px] border border-border bg-card hover:bg-accent items-center justify-center"
          onPress={props.onClearSelection}
        >
          <Text class="text-[11px] text-foreground whitespace-nowrap">
            {t("transactions.batchDelete.clear")}
          </Text>
        </Button>
        <Button
          class="h-7 px-2 rounded-[5px] hover:bg-accent items-center justify-center"
          onPress={props.onExitBatchMode}
        >
          <Text class="text-[11px] text-muted-foreground whitespace-nowrap">
            {t("transactions.batchDelete.exit")}
          </Text>
        </Button>
      </View>
    </View>
  );
}
