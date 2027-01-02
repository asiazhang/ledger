import { signal, Text } from "nsh";
import { Button } from "nsh/base";
import { t } from "nsh/i18n";
import { formatRate } from "../../money";
import { activeTheme, pnlSemanticColor } from "../../theme";
import type { MwrBasis } from "../../types";
import { AppPopover } from "../../components/AppPopover";

export function MwrRateCell(props: {
  rate: number | null | undefined;
  basis?: MwrBasis;
  name: string;
  testID?: string;
}) {
  const tipOpen = signal(false);

  if (props.rate === undefined) {
    return (
      <Text
        testID={props.testID}
        class="text-[12px] leading-[18px] text-muted-foreground tabular-nums"
      >
        -
      </Text>
    );
  }
  if (props.rate === null) {
    return (
      <Text testID={props.testID} class="text-[12px] leading-[18px] text-muted-foreground">
        {t("investments.pnl.notComputable")}
      </Text>
    );
  }

  const rateVal = props.rate;
  const text = () => formatRate(rateVal);
  const color = () => pnlSemanticColor(rateVal, activeTheme());
  const isCumulative = props.basis === "cumulative";

  if (!isCumulative) {
    return (
      <Text
        testID={props.testID}
        class="text-[12px] leading-[18px] font-medium tabular-nums whitespace-nowrap"
        style={{ color: color() }}
      >
        {text()}
      </Text>
    );
  }

  return (
    <AppPopover
      name={`mwr-tip:${props.name}`}
      open={tipOpen}
      onOpenChange={(next) => {
        tipOpen.set(next);
      }}
      placement="bottom"
      align="end"
      popupClass="max-w-[300px] rounded-[10px] border border-border bg-popover shadow-2xl p-3"
      trigger={
        <Button
          testID={props.testID}
          class="px-1 py-0.5 rounded-[4px] hover:bg-accent flex-row items-center"
        >
          <Text
            class="text-[12px] leading-[18px] font-medium tabular-nums whitespace-nowrap"
            style={{ color: color() }}
          >
            {text()}*
          </Text>
        </Button>
      }
    >
      <Text class="text-[12px] text-popover-foreground leading-[18px]">
        {t("investments.concepts.mwrCumulativeTip")}
      </Text>
    </AppPopover>
  );
}
