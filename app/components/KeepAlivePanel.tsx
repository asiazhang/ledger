import { View } from "nsh";

export interface KeepAlivePanelProps {
  active: () => boolean;
  class?: string;
  children: any;
}

export function KeepAlivePanel(props: KeepAlivePanelProps) {
  let visited = props.active();
  const shouldMount = () => {
    if (props.active()) visited = true;
    return visited;
  };

  return (
    <If when={shouldMount()}>
      <View class={props.active() ? (props.class ?? "flex-1 min-h-0") : "hidden"}>
        {props.children}
      </View>
    </If>
  );
}
