import { style } from "@vanilla-extract/css";

export const bsHeader = style({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "8px",
});

export const bsHeaderDate = style({
  marginLeft: "auto",
  fontSize: "12px",
  opacity: 0.7,
});

export const bsSummaryRow = style({
  display: "grid",
  gridTemplateColumns: "1fr auto 1fr auto 1fr",
  alignItems: "center",
  gap: "12px",
  padding: "12px 14px",
  borderRadius: "8px",
  backgroundColor: "color-mix(in srgb, currentColor 4%, transparent)",
  marginBottom: "12px",
  "@media": {
    "(max-width: 720px)": {
      gridTemplateColumns: "1fr",
      gap: "8px",
    },
  },
});

export const bsSummaryItem = style({
  display: "flex",
  flexDirection: "column",
  gap: "2px",
  minWidth: 0,
});

export const bsSummaryLabel = style({
  fontSize: "12px",
  opacity: 0.7,
});

export const bsSummaryValue = style({
  fontSize: "18px",
  fontWeight: 600,
  fontVariantNumeric: "tabular-nums",
});

export const bsSummaryOp = style({
  fontSize: "16px",
  opacity: 0.55,
  textAlign: "center",
  "@media": {
    "(max-width: 720px)": {
      display: "none",
    },
  },
});

export const bsColumns = style({
  display: "grid",
  gridTemplateColumns: "1fr 1fr",
  gap: "16px",
  "@media": {
    "(max-width: 900px)": {
      gridTemplateColumns: "1fr",
    },
  },
});

export const bsSidePanel = style({
  display: "flex",
  flexDirection: "column",
  gap: "12px",
  minWidth: 0,
});

export const bsSideHeading = style({
  fontSize: "13px",
  fontWeight: 600,
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  paddingBottom: "6px",
  borderBottom: "1px solid color-mix(in srgb, currentColor 12%, transparent)",
});

export const bsBucket = style({
  display: "flex",
  flexDirection: "column",
  gap: "4px",
});

export const bsBucketHeader = style({
  display: "flex",
  justifyContent: "space-between",
  alignItems: "center",
  fontSize: "13px",
  fontWeight: 500,
  padding: "4px 6px",
  borderRadius: "6px",
  backgroundColor: "color-mix(in srgb, currentColor 4%, transparent)",
});

export const bsRow = style({
  display: "flex",
  justifyContent: "space-between",
  alignItems: "flex-start",
  gap: "12px",
  padding: "4px 8px",
  fontSize: "13px",
});

export const bsRowMain = style({
  display: "flex",
  flexDirection: "column",
  gap: "2px",
  minWidth: 0,
});

export const bsRowNameLine = style({
  display: "inline-flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "6px",
});

export const bsRowSub = style({
  fontSize: "12px",
  opacity: 0.65,
});

export const bsRowAmount = style({
  fontVariantNumeric: "tabular-nums",
  whiteSpace: "nowrap",
  fontWeight: 500,
});
