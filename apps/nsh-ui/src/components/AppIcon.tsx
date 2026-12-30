import { Canvas, View } from "nsh";
import appIcon from "../../assets/icon.svg";

export function AppIcon(props: { size?: number }) {
  const size = () => props.size ?? 20;

  return (
    <View style={{ width: size(), height: size() }} class="shrink-0">
      <Canvas
        style={{ width: size(), height: size() }}
        draw={(cx, canvasSize) => {
          const w = canvasSize.width || size();
          const h = canvasSize.height || size();
          cx.clearRect(0, 0, w, h);
          cx.drawImage(appIcon, 0, 0, w, h);
        }}
      />
    </View>
  );
}
