import { Canvas, View } from "nsh";
import { isDarkColorScheme } from "../theme";

export function EyeIcon(props: {
  closed: () => boolean;
  tone?: () => "primary" | "foreground" | "muted";
  size?: number;
}) {
  const size = () => props.size ?? 15;
  const strokeColor = () => {
    const dark = isDarkColorScheme();
    const tone = props.tone ? props.tone() : props.closed() ? "primary" : "muted";
    if (tone === "primary") return dark ? "#f59e0b" : "#b45309";
    if (tone === "foreground") return dark ? "#ececec" : "#1f2225";
    return dark ? "#a0a0a0" : "#767c82";
  };

  return (
    <View style={{ width: size(), height: size() }}>
      <Canvas
        style={{ width: size(), height: size() }}
        draw={(cx, canvasSize) => {
          const w = canvasSize.width || size();
          const h = canvasSize.height || size();
          const s = Math.min(w, h) / 24;
          const color = strokeColor();
          const closed = props.closed();

          cx.clearRect(0, 0, w, h);
          cx.save();
          cx.scale(s, s);
          cx.strokeStyle = color;
          cx.lineWidth = 2;
          cx.lineCap = "round";
          cx.lineJoin = "round";

          cx.beginPath();
          cx.moveTo(2.5, 12);
          cx.quadraticCurveTo(6.8, 5.5, 12, 5.5);
          cx.quadraticCurveTo(17.2, 5.5, 21.5, 12);
          cx.quadraticCurveTo(17.2, 18.5, 12, 18.5);
          cx.quadraticCurveTo(6.8, 18.5, 2.5, 12);
          cx.closePath();
          cx.stroke();

          cx.beginPath();
          cx.arc(12, 12, 3, 0, Math.PI * 2);
          cx.stroke();

          if (closed) {
            cx.beginPath();
            cx.moveTo(3.5, 3.5);
            cx.lineTo(20.5, 20.5);
            cx.stroke();
          }

          cx.restore();
        }}
      />
    </View>
  );
}
