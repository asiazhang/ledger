import { signal, Text } from "nsh";
import { Button, Tooltip } from "nsh/base";

const CELL_DRILL_BUTTON_HORIZONTAL_PADDING = 8;
const TRUNCATION_EPSILON = 0.5;

export interface OverflowTooltipButtonProps {
  testID: string;
  tooltipTestID?: string;
  displayText: string;
  fullText: string;
  active: () => boolean;
  onPress: () => void;
}

export function OverflowTooltipButton(props: OverflowTooltipButtonProps) {
  const lineWidth = signal(-1);
  const buttonWidth = signal(-1);
  const showTooltip = () => {
    if (props.fullText.length === 0) return false;
    if (props.displayText !== props.fullText) return true;
    const textW = lineWidth();
    const boxW = buttonWidth();
    return (
      textW >= 0 &&
      boxW > 0 &&
      textW > boxW - CELL_DRILL_BUTTON_HORIZONTAL_PADDING + TRUNCATION_EPSILON
    );
  };

  return (
    <Button
      testID={props.testID}
      tooltip={
        showTooltip() ? (
          <Tooltip
            testID={props.tooltipTestID}
            class="max-w-[320px] rounded-[6px] border border-border bg-popover px-2 py-1 shadow-lg"
          >
            <Text class="text-[12px] text-popover-foreground">{props.fullText}</Text>
          </Tooltip>
        ) : undefined
      }
      class="min-h-6 px-1 rounded-[4px] flex-row items-center justify-start hover:bg-accent shrink min-w-0 overflow-hidden"
      onLayout={(e) => {
        const next = e.bounds.size.width;
        if (next !== buttonWidth()) buttonWidth.set(next);
      }}
      onPress={props.onPress}
    >
      <Text
        class={`text-[12px] leading-[18px] truncate min-w-0 ${
          props.active() ? "text-primary font-medium" : "text-foreground hover:text-primary"
        }`}
        style={{ numberOfLines: 1, textOverflow: "ellipsis" }}
        onTextLayout={(e) => {
          const next = e.lines[0]?.bounds.size.width ?? 0;
          if (next !== lineWidth()) lineWidth.set(next);
        }}
      >
        {props.displayText}
      </Text>
    </Button>
  );
}
