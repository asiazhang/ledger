import { mount, Text, View } from "nsh";
import { isTouchUi, touchControlHeight } from "./responsive";

function ResponsiveTestApp() {
  return (
    <View testID="responsive-probe" class="gap-1">
      <Text testID="is-touch-ui">{String(isTouchUi())}</Text>
      <Text testID="touch-height-h8">{touchControlHeight("h-8")}</Text>
      <Text testID="touch-height-h7">{touchControlHeight("h-7")}</Text>
    </View>
  );
}

mount(() => <ResponsiveTestApp />);
