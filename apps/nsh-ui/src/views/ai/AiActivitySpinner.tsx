import { Canvas, cleanup, createMotion, Easing, motions, View } from "nsh";
import { isDarkColorScheme } from "../../theme";

export type AiSpinnerTone = "primary" | "warning" | "success" | "info";

function spinnerColors(tone: AiSpinnerTone, dark: boolean): { track: string; arc: string } {
  if (tone === "warning") {
    return {
      track: dark ? "rgba(240, 192, 96, 0.25)" : "rgba(212, 136, 6, 0.2)",
      arc: dark ? "#f0c060" : "#d48806",
    };
  }
  if (tone === "success") {
    return {
      track: dark ? "rgba(99, 226, 183, 0.25)" : "rgba(24, 160, 88, 0.2)",
      arc: dark ? "#63e2b7" : "#18a058",
    };
  }
  if (tone === "info") {
    return {
      track: dark ? "rgba(112, 192, 232, 0.25)" : "rgba(32, 128, 240, 0.2)",
      arc: dark ? "#70c0e8" : "#2080f0",
    };
  }
  return {
    track: dark ? "rgba(245, 158, 11, 0.25)" : "rgba(180, 83, 9, 0.2)",
    arc: dark ? "#f59e0b" : "#b45309",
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
