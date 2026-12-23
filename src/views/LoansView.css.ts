import { style } from "@vanilla-extract/css";

export const pageTitle = style({
  fontSize: "20px",
  fontWeight: 600,
});

export const sectionTitle = style({
  fontSize: "16px",
  fontWeight: 600,
});

export const summaryGrid = style({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
  gap: "12px",
});

export const summaryLabel = style({
  fontSize: "12px",
});

export const summaryValue = style({
  marginTop: "4px",
  fontSize: "20px",
  fontWeight: 600,
  fontVariantNumeric: "tabular-nums",
});

export const loanName = style({
  fontSize: "16px",
  fontWeight: 600,
});

export const cardPrimaryRow = style({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
  gap: "12px",
  marginTop: "12px",
});

export const metricBlock = style({
  display: "flex",
  flexDirection: "column",
  gap: "2px",
});

export const metricLabel = style({
  fontSize: "12px",
});

export const metricValue = style({
  fontSize: "18px",
  fontWeight: 600,
  fontVariantNumeric: "tabular-nums",
});

export const progressBlock = style({
  marginTop: "12px",
  display: "flex",
  flexDirection: "column",
  gap: "6px",
});

export const progressHeader = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "8px",
  flexWrap: "wrap",
  fontSize: "12px",
});

export const loanMeta = style({
  marginTop: "12px",
  fontSize: "13px",
});
