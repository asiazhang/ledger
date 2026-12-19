import { style } from "@vanilla-extract/css";

export const accountFlowName = style({
  display: "inline-flex",
  alignItems: "center",
});

export const accountFlowMobile = style({
  display: "flex",
  flexDirection: "column",
  gap: "2px",
  minWidth: 0,
});

export const accountFlowMobileSub = style({
  fontSize: "12px",
  opacity: 0.65,
});
