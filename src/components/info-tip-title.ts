import { h } from "vue";
import InfoTip from "@/components/InfoTip.vue";

export interface InfoTipTitleProps {
  text: string;
  ariaLabel?: string;
  testId?: string;
}

export function withInfoTipTitle(title: string, tipProps: InfoTipTitleProps) {
  return h("span", { style: { display: "inline-flex", alignItems: "center", gap: "4px" } }, [
    title,
    h(InfoTip, tipProps),
  ]);
}
