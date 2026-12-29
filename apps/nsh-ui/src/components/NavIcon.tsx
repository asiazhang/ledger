import { Canvas, View, type CanvasRenderingContext2D } from "nsh";
import { isDarkColorScheme } from "../theme";

export type NavIconTone = "primary" | "foreground" | "muted" | "disabled";

function drawNavGlyph(cx: CanvasRenderingContext2D, name: string, color: string): void {
  cx.strokeStyle = color;
  cx.fillStyle = color;
  cx.lineWidth = 1.9;
  cx.lineCap = "round";
  cx.lineJoin = "round";

  switch (name) {
    case "dashboard": {
      cx.beginPath();
      cx.roundRect(4, 4, 6.5, 6.5, 1.5);
      cx.roundRect(13.5, 4, 6.5, 6.5, 1.5);
      cx.roundRect(4, 13.5, 6.5, 6.5, 1.5);
      cx.roundRect(13.5, 13.5, 6.5, 6.5, 1.5);
      cx.stroke();
      break;
    }
    case "transactions": {
      cx.beginPath();
      cx.moveTo(4.5, 8.5);
      cx.lineTo(19.5, 8.5);
      cx.moveTo(15.5, 4.5);
      cx.lineTo(19.5, 8.5);
      cx.lineTo(15.5, 12.5);
      cx.moveTo(19.5, 15.5);
      cx.lineTo(4.5, 15.5);
      cx.moveTo(8.5, 11.5);
      cx.lineTo(4.5, 15.5);
      cx.lineTo(8.5, 19.5);
      cx.stroke();
      break;
    }
    case "search": {
      cx.beginPath();
      cx.arc(10.8, 10.8, 6.3, 0, Math.PI * 2);
      cx.stroke();
      cx.beginPath();
      cx.moveTo(15.4, 15.4);
      cx.lineTo(20, 20);
      cx.stroke();
      break;
    }
    case "accounts": {
      cx.beginPath();
      cx.roundRect(3.5, 5.5, 17, 13, 2.5);
      cx.stroke();
      cx.beginPath();
      cx.moveTo(14.5, 10.2);
      cx.lineTo(20.5, 10.2);
      cx.lineTo(20.5, 13.8);
      cx.lineTo(14.5, 13.8);
      cx.quadraticCurveTo(13, 13.8, 13, 12);
      cx.quadraticCurveTo(13, 10.2, 14.5, 10.2);
      cx.stroke();
      cx.beginPath();
      cx.arc(15.6, 12, 0.9, 0, Math.PI * 2);
      cx.fill();
      break;
    }
    case "ai": {
      cx.beginPath();
      cx.moveTo(12, 3.5);
      cx.quadraticCurveTo(12.8, 11.2, 20.5, 12);
      cx.quadraticCurveTo(12.8, 12.8, 12, 20.5);
      cx.quadraticCurveTo(11.2, 12.8, 3.5, 12);
      cx.quadraticCurveTo(11.2, 11.2, 12, 3.5);
      cx.closePath();
      cx.stroke();
      cx.beginPath();
      cx.arc(18.5, 5.5, 1.1, 0, Math.PI * 2);
      cx.fill();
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
    case "budget": {
      cx.beginPath();
      cx.arc(12, 12, 8.5, 0, Math.PI * 2);
      cx.stroke();
      cx.beginPath();
      cx.moveTo(12, 3.5);
      cx.lineTo(12, 12);
      cx.lineTo(19.5, 16);
      cx.stroke();
      break;
    }
    case "reports": {
      cx.beginPath();
      cx.moveTo(4, 19.5);
      cx.lineTo(20, 19.5);
      cx.moveTo(7.5, 19.5);
      cx.lineTo(7.5, 13);
      cx.moveTo(12, 19.5);
      cx.lineTo(12, 7.5);
      cx.moveTo(16.5, 19.5);
      cx.lineTo(16.5, 10.5);
      cx.stroke();
      break;
    }
    case "scheduled":
    case "subscriptions": {
      cx.beginPath();
      cx.roundRect(4, 6, 16, 14, 2.5);
      cx.moveTo(4, 10.5);
      cx.lineTo(20, 10.5);
      cx.moveTo(8.5, 3.8);
      cx.lineTo(8.5, 7);
      cx.moveTo(15.5, 3.8);
      cx.lineTo(15.5, 7);
      cx.stroke();
      cx.beginPath();
      cx.arc(12, 15.2, 2.6, 0, Math.PI * 2);
      cx.stroke();
      break;
    }
    case "installments": {
      cx.beginPath();
      cx.roundRect(3.5, 5.5, 17, 13, 2.5);
      cx.moveTo(3.5, 10);
      cx.lineTo(20.5, 10);
      cx.moveTo(9, 10);
      cx.lineTo(9, 18.5);
      cx.moveTo(15, 10);
      cx.lineTo(15, 18.5);
      cx.stroke();
      break;
    }
    case "transfers": {
      cx.beginPath();
      cx.moveTo(4.5, 8.5);
      cx.lineTo(19.5, 8.5);
      cx.moveTo(15.5, 4.5);
      cx.lineTo(19.5, 8.5);
      cx.lineTo(15.5, 12.5);
      cx.moveTo(19.5, 15.5);
      cx.lineTo(4.5, 15.5);
      cx.moveTo(8.5, 11.5);
      cx.lineTo(4.5, 15.5);
      cx.lineTo(8.5, 19.5);
      cx.stroke();
      break;
    }
    case "merchants": {
      cx.beginPath();
      cx.moveTo(4, 9.5);
      cx.lineTo(5.8, 4.5);
      cx.lineTo(18.2, 4.5);
      cx.lineTo(20, 9.5);
      cx.stroke();
      cx.beginPath();
      cx.moveTo(4, 9.5);
      cx.quadraticCurveTo(6.5, 12.2, 9, 9.5);
      cx.quadraticCurveTo(12, 12.2, 15, 9.5);
      cx.quadraticCurveTo(17.5, 12.2, 20, 9.5);
      cx.stroke();
      cx.beginPath();
      cx.moveTo(6, 11.2);
      cx.lineTo(6, 19.5);
      cx.lineTo(18, 19.5);
      cx.lineTo(18, 11.2);
      cx.moveTo(10, 19.5);
      cx.lineTo(10, 14.8);
      cx.lineTo(14, 14.8);
      cx.lineTo(14, 19.5);
      cx.stroke();
      break;
    }
    case "investments": {
      cx.beginPath();
      cx.moveTo(3.5, 16.5);
      cx.lineTo(9, 11);
      cx.lineTo(13.2, 14.5);
      cx.lineTo(20.5, 7);
      cx.moveTo(15.5, 7);
      cx.lineTo(20.5, 7);
      cx.lineTo(20.5, 12);
      cx.stroke();
      break;
    }
    case "items": {
      cx.beginPath();
      cx.moveTo(12, 3.5);
      cx.lineTo(20, 8);
      cx.lineTo(20, 16);
      cx.lineTo(12, 20.5);
      cx.lineTo(4, 16);
      cx.lineTo(4, 8);
      cx.closePath();
      cx.stroke();
      cx.beginPath();
      cx.moveTo(4, 8);
      cx.lineTo(12, 12.5);
      cx.lineTo(20, 8);
      cx.moveTo(12, 12.5);
      cx.lineTo(12, 20.5);
      cx.stroke();
      break;
    }
    case "policies": {
      cx.beginPath();
      cx.moveTo(12, 3.5);
      cx.lineTo(19, 6.5);
      cx.lineTo(19, 11.5);
      cx.quadraticCurveTo(19, 17, 12, 20.5);
      cx.quadraticCurveTo(5, 17, 5, 11.5);
      cx.lineTo(5, 6.5);
      cx.closePath();
      cx.stroke();
      cx.beginPath();
      cx.moveTo(9, 12);
      cx.lineTo(11.2, 14.2);
      cx.lineTo(15.2, 10);
      cx.stroke();
      break;
    }
    case "physicalAssets": {
      cx.beginPath();
      cx.moveTo(3.5, 11);
      cx.lineTo(12, 4);
      cx.lineTo(20.5, 11);
      cx.moveTo(6, 9.2);
      cx.lineTo(6, 19.5);
      cx.lineTo(18, 19.5);
      cx.lineTo(18, 9.2);
      cx.moveTo(9.8, 19.5);
      cx.lineTo(9.8, 14);
      cx.lineTo(14.2, 14);
      cx.lineTo(14.2, 19.5);
      cx.stroke();
      break;
    }
    case "insurers": {
      cx.beginPath();
      cx.moveTo(4, 9);
      cx.lineTo(12, 4.2);
      cx.lineTo(20, 9);
      cx.closePath();
      cx.stroke();
      cx.beginPath();
      cx.moveTo(6.5, 11.2);
      cx.lineTo(6.5, 17.5);
      cx.moveTo(12, 11.2);
      cx.lineTo(12, 17.5);
      cx.moveTo(17.5, 11.2);
      cx.lineTo(17.5, 17.5);
      cx.moveTo(4, 19.5);
      cx.lineTo(20, 19.5);
      cx.stroke();
      break;
    }
    case "pension": {
      cx.beginPath();
      cx.moveTo(3.5, 17);
      cx.lineTo(20.5, 17);
      cx.moveTo(7, 20);
      cx.lineTo(17, 20);
      cx.stroke();
      cx.beginPath();
      cx.arc(12, 16.5, 5, Math.PI, 0);
      cx.stroke();
      cx.beginPath();
      cx.moveTo(12, 5.5);
      cx.lineTo(12, 8.2);
      cx.moveTo(6.2, 8.8);
      cx.lineTo(7.9, 10.6);
      cx.moveTo(17.8, 8.8);
      cx.lineTo(16.1, 10.6);
      cx.stroke();
      break;
    }
    case "savingsGoals": {
      cx.beginPath();
      cx.arc(12, 12, 8.5, 0, Math.PI * 2);
      cx.stroke();
      cx.beginPath();
      cx.arc(12, 12, 4.8, 0, Math.PI * 2);
      cx.stroke();
      cx.beginPath();
      cx.arc(12, 12, 1.4, 0, Math.PI * 2);
      cx.fill();
      break;
    }
    case "loans": {
      cx.beginPath();
      cx.roundRect(3.5, 6, 17, 12, 2.5);
      cx.moveTo(3.5, 10.5);
      cx.lineTo(20.5, 10.5);
      cx.moveTo(7.5, 14.5);
      cx.lineTo(11, 14.5);
      cx.moveTo(14.5, 14.5);
      cx.lineTo(16.5, 14.5);
      cx.stroke();
      break;
    }
    default: {
      cx.beginPath();
      cx.arc(12, 12, 3, 0, Math.PI * 2);
      cx.fill();
      break;
    }
  }
}

export function NavIcon(props: { name: () => string; tone?: () => NavIconTone; size?: number }) {
  const size = () => props.size ?? 15;
  const strokeColor = () => {
    const dark = isDarkColorScheme();
    const tone = props.tone ? props.tone() : "muted";
    if (tone === "primary") return dark ? "#f59e0b" : "#b45309";
    if (tone === "foreground") return dark ? "#ececec" : "#1f2225";
    if (tone === "disabled") return dark ? "#767c82" : "#9ca3af";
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
          const name = props.name();

          cx.clearRect(0, 0, w, h);
          cx.save();
          cx.scale(s, s);
          drawNavGlyph(cx, name, color);
          cx.restore();
        }}
      />
    </View>
  );
}
