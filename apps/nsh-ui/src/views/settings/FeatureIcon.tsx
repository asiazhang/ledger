import { View } from "nsh";
import { NavIcon } from "../../components";
import type { ClosableFeatureId } from "../../state/featureToggles";

export function FeatureIcon(props: {
  id: () => ClosableFeatureId;
  enabled: () => boolean;
  size?: number;
}) {
  return (
    <View
      class={`w-10 h-10 rounded-[10px] items-center justify-center shrink-0 ${
        props.enabled()
          ? "bg-primary/12 border border-primary/20"
          : "bg-muted border border-border/60"
      }`}
    >
      <NavIcon
        name={props.id}
        tone={() => (props.enabled() ? "primary" : "disabled")}
        size={props.size ?? 22}
      />
    </View>
  );
}
