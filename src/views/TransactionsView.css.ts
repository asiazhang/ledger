import { style } from "@vanilla-extract/css";

export const paginationHint = style({
  fontSize: "12px",
  textAlign: "right",
});

export const paginationTotal = style({
  whiteSpace: "nowrap",
});

export const paginationMobile = style({
  flexWrap: "wrap",
});

export const fabSafeSpacer = style({
  height: "calc(72px + env(safe-area-inset-bottom, 0px))",
  flex: "none",
});

export const touchTarget = style({
  minHeight: "44px",
});

export const switchLabelTouch = style({
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
  minHeight: "44px",
  userSelect: "none",
});

export const toolbarRow = style({
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "8px",
});

export const toolbarGroup = style({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "8px",
  minWidth: 0,
});

export const paginationRow = style({
  display: "flex",
  justifyContent: "flex-end",
  flexWrap: "wrap",
  alignItems: "center",
});
