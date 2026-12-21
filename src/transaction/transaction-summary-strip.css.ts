import { style } from "@vanilla-extract/css";
import { appVars } from "@ledger/theme/app-theme.css.ts";

export const summaryStrip = style({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: "4px 16px",
  padding: "6px 12px",
  borderRadius: appVars.radius.base,
  backgroundColor: appVars.background.card,
  border: `1px solid ${appVars.border.divider}`,
  fontSize: "12px",
  lineHeight: "1.5",
});

export const summaryItem = style({
  display: "inline-flex",
  alignItems: "baseline",
  gap: "6px",
  whiteSpace: "nowrap",
});

export const summaryLabel = style({
  color: appVars.text.tertiary,
});

export const summaryValue = style({
  fontVariantNumeric: "tabular-nums",
  fontWeight: 600,
  color: appVars.text.primary,
});
