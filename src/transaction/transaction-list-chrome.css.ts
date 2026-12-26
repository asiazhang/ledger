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

export const paginationRow = style({
  display: "flex",
  justifyContent: "flex-end",
  flexWrap: "wrap",
  alignItems: "center",
});

export const touchTarget = style({
  minHeight: "44px",
});

export const switchLabel = style({
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
  userSelect: "none",
});

export const switchLabelTouch = style({
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
  minHeight: "44px",
  userSelect: "none",
});

export const filterBarRow = style({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "8px",
});

export const filterControlsContents = style({
  display: "contents",
});

export const filterControlsMobileBody = style({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "8px",
  width: "100%",
  order: 5,
});

export const filterSpacer = style({
  flex: "1 1 0",
  minWidth: 0,
  order: 2,
});
