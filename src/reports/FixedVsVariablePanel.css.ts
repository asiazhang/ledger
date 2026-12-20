import { style } from "@vanilla-extract/css";

export const fixedSourceName = style({
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
  flexWrap: "wrap",
});

export const fixedMobileCell = style({
  display: "flex",
  flexDirection: "column",
  gap: "2px",
  minWidth: 0,
});

export const fixedMobileSub = style({
  fontSize: "12px",
  opacity: 0.65,
});

export const fixedSectionTitle = style({
  marginBottom: "8px",
});
