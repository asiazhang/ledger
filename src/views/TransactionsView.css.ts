import { style } from "@vanilla-extract/css";

export const fabSafeSpacer = style({
  height: "calc(72px + env(safe-area-inset-bottom, 0px))",
  flex: "none",
});
