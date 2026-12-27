import { Text, View } from "nsh";
import { t } from "../../i18n";
import { backfillProgress } from "./investmentHelpers";

export function HistoryBackfillIndicator() {
  return (
    <If when={backfillProgress() !== null}>
      <View
        testID="history-backfill-indicator"
        class="rounded-[8px] border border-info/35 bg-info/10 px-3 py-1.5 flex-row items-center gap-2"
      >
        <Text class="text-[12px] text-info">
          {t("investments.backfill.progress", {
            done: backfillProgress()?.done ?? 0,
            total: backfillProgress()?.total ?? 0,
          })}
        </Text>
      </View>
    </If>
  );
}
