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
