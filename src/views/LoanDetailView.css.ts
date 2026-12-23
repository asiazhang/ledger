import { style } from "@vanilla-extract/css";

export const pageTitle = style({
  fontSize: "20px",
  fontWeight: 600,
});

export const sectionTitle = style({
  fontSize: "16px",
  fontWeight: 600,
});

export const overviewGrid = style({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
  gap: "12px",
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
  fontSize: "20px",
  fontWeight: 600,
  fontVariantNumeric: "tabular-nums",
});

export const metricSub = style({
  fontSize: "12px",
});

export const progressBlock = style({
  marginTop: "16px",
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

export const tableCellNum = style({
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
});
