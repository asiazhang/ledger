import { style } from "@vanilla-extract/css";
import { appVars } from "@ledger/theme/app-theme.css.ts";
import { sprinkles } from "@ledger/theme/sprinkles.css.ts";

export const pageContainer = style([
  sprinkles({ display: "flex", flexDirection: "column" }),
  { gap: "16px" },
]);

export const headerBar = style([
  sprinkles({ display: "flex", alignItems: "center", justifyContent: "space-between" }),
  { gap: "12px", flexWrap: "wrap" },
]);

export const headerMeta = style([
  sprinkles({ display: "flex", alignItems: "center" }),
  { gap: "10px", flexWrap: "wrap" },
]);

export const workbenchDesktop = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1.12fr) minmax(0, 0.88fr)",
  gap: "16px",
  alignItems: "start",
});

export const workbenchMobile = style([
  sprinkles({ display: "flex", flexDirection: "column" }),
  { gap: "16px" },
]);

export const leftColumn = style([
  sprinkles({ display: "flex", flexDirection: "column" }),
  { gap: "16px", minWidth: 0 },
]);

export const rightColumnSticky = style({
  position: "sticky",
  top: "16px",
  minWidth: 0,
});

export const formGrid = style({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: "12px",
});

export const formGridSingle = style([
  sprinkles({ display: "flex", flexDirection: "column" }),
  { gap: "12px" },
]);

export const switchRow = style([
  sprinkles({ display: "flex", alignItems: "center", justifyContent: "space-between" }),
  { gap: "12px", paddingTop: "4px" },
]);

export const heroGrid = style({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: "12px",
});

export const heroCard = style([
  sprinkles({ borderRadius: "base", background: "body" }),
  {
    padding: "14px 16px",
    border: `1px solid ${appVars.border.divider}`,
  },
]);

export const heroValue = style([
  sprinkles({ color: "textPrimary" }),
  { fontSize: "28px", lineHeight: "1.2", fontWeight: 600, marginTop: "4px" },
]);

export const metricRow = style([
  sprinkles({ display: "flex", alignItems: "center", justifyContent: "space-between" }),
  {
    gap: "12px",
    padding: "6px 0",
    borderBottom: `1px solid ${appVars.border.divider}`,
  },
]);

export const checklistList = style([
  sprinkles({ display: "flex", flexDirection: "column" }),
  { gap: "8px", margin: 0, paddingLeft: "18px" },
]);

export const noticeText = style([
  sprinkles({ color: "textTertiary" }),
  { fontSize: "12px", lineHeight: "1.5" },
]);

export const stageBlock = style([
  sprinkles({ borderRadius: "base", background: "body" }),
  {
    padding: "12px 14px",
    border: `1px solid ${appVars.border.divider}`,
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  },
]);

export const stageTitle = style([
  sprinkles({ color: "textPrimary" }),
  { fontSize: "13px", fontWeight: 600 },
]);

export const metricValueGroup = style([
  sprinkles({ display: "flex", alignItems: "center" }),
  { gap: "8px" },
]);
