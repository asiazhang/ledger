import { Canvas, cleanup, createMotion, Easing, motions, View } from "nsh";
import { isDarkColorScheme, themeToken, withAlpha } from "../../theme";

export type AiSpinnerTone = "primary" | "warning" | "success" | "info";

function spinnerColors(tone: AiSpinnerTone, dark: boolean): { track: string; arc: string } {
  const alpha = dark ? 0.25 : 0.2;
  const arc =
    tone === "warning"
      ? themeToken("warning")
      : tone === "success"
        ? themeToken("success")
        : tone === "info"
          ? themeToken("info")
          : themeToken("primary");
  return {
    track: withAlpha(arc, alpha),
    arc,
  };
}

export function AiActivitySpinner(props: { size?: number; tone?: AiSpinnerTone; testID?: string }) {
  const size = () => props.size ?? 13;
  const tone = () => props.tone ?? "primary";
  const motion = createMotion({
    enter: {
      ...motions.spin,
      duration: 900,
      easing: Easing.linear,
      iterations: "infinite",
    },
  });

  cleanup(() => {
    motion.stop();
  });

  return (
    <View
      testID={props.testID}
      class="shrink-0"
      style={{
        width: size(),
        height: size(),
        transform: motion.transform,
      }}
    >
      <Canvas
        style={{ width: size(), height: size() }}
        draw={(cx, canvasSize) => {
          const w = canvasSize.width || size();
          const h = canvasSize.height || size();
          const s = Math.min(w, h) / 24;
          const colors = spinnerColors(tone(), isDarkColorScheme());

          cx.clearRect(0, 0, w, h);
          cx.save();
          cx.scale(s, s);
          cx.lineWidth = 3;
          cx.lineCap = "round";

          cx.strokeStyle = colors.track;
          cx.beginPath();
          cx.arc(12, 12, 8.5, 0, Math.PI * 2);
          cx.stroke();

          cx.strokeStyle = colors.arc;
          cx.beginPath();
          cx.arc(12, 12, 8.5, -Math.PI / 2, Math.PI * 0.65);
          cx.stroke();
          cx.restore();
        }}
      />
    </View>
  );
}
