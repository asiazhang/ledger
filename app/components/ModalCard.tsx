import { Scroll, View } from "nsh";
import { isPhoneTier, modalCardClass, modalCardStyle } from "../state/responsive";
import { MODAL_WHEEL_LINE_HEIGHT_PX, scrollWheelLineHeight } from "./scrollWheel";

export interface ModalCardProps {
  width: number;
  maxHeight?: number;
  class?: string;
  contentClass?: string;
  testID?: string;
  children: any;
}

export function ModalCard(props: ModalCardProps) {
  const outerClass = () => (props.class ? `${modalCardClass()} ${props.class}` : modalCardClass());

  return (
    <View
      testID={props.testID}
      class={outerClass()}
      style={modalCardStyle(props.width, props.maxHeight)}
    >
      {props.contentClass ? (
        <Scroll
          smoothWheel
          wheelLineHeight={scrollWheelLineHeight(MODAL_WHEEL_LINE_HEIGHT_PX)}
          class={isPhoneTier() ? "flex-1 min-h-0" : "min-h-0"}
        >
          <View class={props.contentClass}>{props.children}</View>
        </Scroll>
      ) : (
        props.children
      )}
    </View>
  );
}
