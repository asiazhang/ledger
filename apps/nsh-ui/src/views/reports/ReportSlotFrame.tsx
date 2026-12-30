import { Text, View } from "nsh";
import { Button } from "nsh/base";
import { t } from "../../i18n";

export function ReportSlotFrame(props: {
  testID: string;
  loading: () => boolean;
  error: () => string | null;
  onRetry: () => void;
  children?: any;
}) {
  return (
    <View testID={`report-slot-${props.testID}`} class="gap-2">
      <If
        when={props.error() !== null}
        else={
          <View class="relative">
            {props.children}
            <If when={props.loading()}>
              <View
                testID={`report-slot-loading-${props.testID}`}
                class="rounded-[12px] bg-card/70 px-3 py-1.5 items-center justify-center border border-border mt-2"
              >
                <Text class="text-[12px] text-muted-foreground">
                  {t("common.globalBusyBar.label")}
                </Text>
              </View>
            </If>
          </View>
        }
      >
        <View
          testID={`report-slot-error-${props.testID}`}
          class="rounded-[12px] border border-destructive/40 bg-destructive/10 p-4 flex-row items-center justify-between gap-3"
        >
          <Text class="text-[13px] text-destructive flex-1">{props.error() ?? ""}</Text>
          <Button
            testID={`report-slot-retry-${props.testID}`}
            class="h-8 px-3 rounded-[8px] border border-border bg-card items-center justify-center hover:bg-accent"
            onPress={() => {
              props.onRetry();
            }}
          >
            <Text class="text-[12px] text-foreground">{t("common.retry")}</Text>
          </Button>
        </View>
      </If>
    </View>
  );
}
