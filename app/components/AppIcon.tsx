import { Image } from "nsh";
import appIcon from "../../assets/icon.svg";

export function AppIcon(props: { size?: number }) {
  const size = () => props.size ?? 20;

  return (
    <Image
      src={appIcon}
      fadeDuration={0}
      class="shrink-0"
      style={{ width: size(), height: size(), objectFit: "contain" }}
    />
  );
}
