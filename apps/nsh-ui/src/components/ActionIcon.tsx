import { Canvas, View, type CanvasRenderingContext2D } from "nsh";
import { isDarkColorScheme } from "../theme";

export type ActionIconName =
  | "plus"
  | "search"
  | "trash"
  | "tag"
  | "pencil"
  | "help"
  | "refresh"
  | "archive"
  | "eye"
  | "eye-off"
  | "x"
  | "settings"
  | "chevron-left"
  | "chevron-right"
  | "download"
  | "list"
  | "clock";

export type ActionIconTone =
  | "primary"
  | "onPrimary"
  | "foreground"
  | "muted"
  | "danger"
  | "onDanger"
  | "warning"
  | "success";

function drawActionGlyph(cx: CanvasRenderingContext2D, name: ActionIconName, color: string): void {
  cx.strokeStyle = color;
  cx.fillStyle = color;
  cx.lineWidth = 2;
  cx.lineCap = "round";
  cx.lineJoin = "round";

  switch (name) {
    case "plus": {
      cx.beginPath();
      cx.moveTo(12, 5);
      cx.lineTo(12, 19);
      cx.moveTo(5, 12);
      cx.lineTo(19, 12);
      cx.stroke();
      break;
    }
    case "search": {
      cx.beginPath();
      cx.arc(10.8, 10.8, 6.2, 0, Math.PI * 2);
      cx.stroke();
      cx.beginPath();
      cx.moveTo(15.4, 15.4);
      cx.lineTo(20, 20);
      cx.stroke();
      break;
    }
    case "trash": {
      cx.beginPath();
      cx.moveTo(4.5, 7);
      cx.lineTo(19.5, 7);
      cx.moveTo(9, 7);
      cx.lineTo(9.8, 4.5);
      cx.lineTo(14.2, 4.5);
      cx.lineTo(15, 7);
      cx.stroke();
      cx.beginPath();
      cx.moveTo(6.5, 7);
      cx.lineTo(7.5, 19.5);
      cx.lineTo(16.5, 19.5);
      cx.lineTo(17.5, 7);
      cx.stroke();
      cx.beginPath();
      cx.moveTo(10.2, 10.8);
      cx.lineTo(10.5, 16);
      cx.moveTo(13.8, 10.8);
      cx.lineTo(13.5, 16);
      cx.stroke();
      break;
    }
    case "tag": {
      cx.beginPath();
      cx.moveTo(4.5, 4.5);
      cx.lineTo(11.5, 4.5);
      cx.lineTo(19.5, 12.5);
      cx.lineTo(12.5, 19.5);
      cx.lineTo(4.5, 11.5);
      cx.closePath();
      cx.stroke();
      cx.beginPath();
      cx.arc(8.6, 8.6, 1.2, 0, Math.PI * 2);
      cx.fill();
      break;
    }
    case "pencil": {
      cx.beginPath();
      cx.moveTo(15.5, 4.5);
      cx.lineTo(19.5, 8.5);
      cx.lineTo(9, 19);
      cx.lineTo(4.5, 19.5);
      cx.lineTo(5, 15);
      cx.closePath();
      cx.stroke();
      cx.beginPath();
      cx.moveTo(13.2, 6.8);
      cx.lineTo(17.2, 10.8);
      cx.stroke();
      break;
    }
    case "help": {
      cx.beginPath();
      cx.arc(12, 12, 8.5, 0, Math.PI * 2);
      cx.stroke();
      cx.beginPath();
      cx.moveTo(9.5, 9.6);
      cx.quadraticCurveTo(9.7, 7, 12.1, 7);
      cx.quadraticCurveTo(14.5, 7, 14.5, 9.3);
      cx.quadraticCurveTo(14.5, 10.8, 12.6, 11.7);
      cx.quadraticCurveTo(12, 12.1, 12, 13.5);
      cx.stroke();
      cx.beginPath();
      cx.arc(12, 16.5, 1, 0, Math.PI * 2);
      cx.fill();
      break;
    }
    case "refresh": {
      cx.beginPath();
      cx.arc(12, 12, 7.2, Math.PI * 0.25, Math.PI * 1.82);
      cx.stroke();
      cx.beginPath();
      cx.moveTo(14.5, 4.5);
      cx.lineTo(19, 6.8);
      cx.lineTo(16.8, 11);
      cx.stroke();
      break;
    }
    case "archive": {
      cx.beginPath();
      cx.roundRect(3.5, 5, 17, 4, 1.2);
      cx.stroke();
      cx.beginPath();
      cx.moveTo(5.2, 9);
      cx.lineTo(5.2, 18.2);
      cx.quadraticCurveTo(5.2, 19.5, 6.5, 19.5);
      cx.lineTo(17.5, 19.5);
      cx.quadraticCurveTo(18.8, 19.5, 18.8, 18.2);
      cx.lineTo(18.8, 9);
      cx.stroke();
      cx.beginPath();
      cx.moveTo(9.5, 13.2);
      cx.lineTo(14.5, 13.2);
      cx.stroke();
      break;
    }
    case "eye":
    case "eye-off": {
      cx.beginPath();
      cx.moveTo(3, 12);
      cx.quadraticCurveTo(7.5, 6, 12, 6);
      cx.quadraticCurveTo(16.5, 6, 21, 12);
      cx.quadraticCurveTo(16.5, 18, 12, 18);
      cx.quadraticCurveTo(7.5, 18, 3, 12);
      cx.closePath();
      cx.stroke();
      cx.beginPath();
      cx.arc(12, 12, 2.6, 0, Math.PI * 2);
      cx.stroke();
      if (name === "eye-off") {
        cx.beginPath();
        cx.moveTo(5, 5);
        cx.lineTo(19, 19);
        cx.stroke();
      }
      break;
    }
    case "x": {
      cx.beginPath();
      cx.moveTo(6.5, 6.5);
      cx.lineTo(17.5, 17.5);
      cx.moveTo(17.5, 6.5);
      cx.lineTo(6.5, 17.5);
      cx.stroke();
      break;
    }
    case "settings": {
      cx.beginPath();
      cx.arc(12, 12, 3.2, 0, Math.PI * 2);
      cx.stroke();
      cx.beginPath();
      cx.arc(12, 12, 6.2, 0, Math.PI * 2);
      cx.stroke();
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4;
        cx.beginPath();
        cx.moveTo(12 + Math.cos(a) * 6.2, 12 + Math.sin(a) * 6.2);
        cx.lineTo(12 + Math.cos(a) * 9, 12 + Math.sin(a) * 9);
        cx.stroke();
      }
      break;
    }
    case "chevron-left": {
      cx.beginPath();
      cx.moveTo(14.8, 6);
      cx.lineTo(8.8, 12);
      cx.lineTo(14.8, 18);
      cx.stroke();
      break;
    }
    case "chevron-right": {
      cx.beginPath();
      cx.moveTo(9.2, 6);
      cx.lineTo(15.2, 12);
      cx.lineTo(9.2, 18);
      cx.stroke();
      break;
    }
    case "download": {
      cx.beginPath();
      cx.moveTo(12, 4.5);
      cx.lineTo(12, 14.8);
      cx.moveTo(7.8, 10.8);
      cx.lineTo(12, 15);
      cx.lineTo(16.2, 10.8);
      cx.stroke();
      cx.beginPath();
      cx.moveTo(5, 19);
      cx.lineTo(19, 19);
      cx.stroke();
      break;
    }
    case "list": {
      cx.beginPath();
      cx.moveTo(8, 7);
      cx.lineTo(19, 7);
      cx.moveTo(8, 12);
      cx.lineTo(19, 12);
      cx.moveTo(8, 17);
      cx.lineTo(19, 17);
      cx.stroke();
      cx.beginPath();
      cx.arc(5, 7, 0.9, 0, Math.PI * 2);
      cx.arc(5, 12, 0.9, 0, Math.PI * 2);
      cx.arc(5, 17, 0.9, 0, Math.PI * 2);
      cx.fill();
      break;
    }
    case "clock": {
      cx.beginPath();
      cx.arc(12, 12, 8.5, 0, Math.PI * 2);
      cx.stroke();
      cx.beginPath();
      cx.moveTo(12, 7);
      cx.lineTo(12, 12);
      cx.lineTo(15.5, 14);
      cx.stroke();
      break;
    }
  }
}

export function ActionIcon(props: {
  name: ActionIconName | (() => ActionIconName);
  tone?: ActionIconTone | (() => ActionIconTone);
  size?: number;
}) {
  const size = () => props.size ?? 14;
  const strokeColor = () => {
    const dark = isDarkColorScheme();
    const tone = typeof props.tone === "function" ? props.tone() : (props.tone ?? "foreground");
    if (tone === "primary") return dark ? "#f59e0b" : "#b45309";
    if (tone === "onPrimary") return dark ? "#1c1005" : "#ffffff";
    if (tone === "danger") return dark ? "#e88080" : "#d03050";
    if (tone === "onDanger") return dark ? "#240a0e" : "#ffffff";
    if (tone === "warning") return dark ? "#f0c060" : "#d48806";
    if (tone === "success") return dark ? "#63e2b7" : "#18a058";
    if (tone === "muted") return dark ? "#a0a0a0" : "#767c82";
    return dark ? "#ececec" : "#1f2225";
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
          const name = typeof props.name === "function" ? props.name() : props.name;

          cx.clearRect(0, 0, w, h);
          cx.save();
          cx.scale(s, s);
          drawActionGlyph(cx, name, color);
          cx.restore();
        }}
      />
    </View>
  );
}
