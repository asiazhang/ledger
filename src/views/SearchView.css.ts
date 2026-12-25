import { style } from "@vanilla-extract/css";

export const searchControls = style({
  display: "flex",
  flexDirection: "column",
  gap: "12px",
});

export const searchAmountRange = style({
  display: "inline-flex",
  alignItems: "center",
  gap: "8px",
});

export const searchAmountRangeMobile = style({
  display: "flex",
  alignItems: "center",
  gap: "8px",
  width: "100%",
});

export const searchAmountInputDesktop = style({
  width: "150px",
});

export const searchAmountInputMobile = style({
  flex: 1,
  minWidth: 0,
});

export const searchAmountSep = style({
  flex: "none",
  opacity: 0.6,
});

export const searchEmptyCenter = style({
  flexGrow: 1,
  minHeight: "160px",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
});

export const searchLoadingPlaceholder = style({
  minHeight: "120px",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
});

export const searchPaginationMobile = style({
  flexWrap: "wrap",
});

export const searchPaginationRow = style({
  display: "flex",
  justifyContent: "flex-end",
  flexWrap: "wrap",
  alignItems: "center",
});

export const searchPaginationHint = style({
  fontSize: "12px",
  textAlign: "right",
});

export const searchDetailFooter = style({
  display: "flex",
  justifyContent: "flex-end",
});
