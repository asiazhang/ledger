import { style } from "@vanilla-extract/css";
import { appVars } from "@ledger/theme/app-theme.css.ts";
import { sprinkles } from "@ledger/theme/sprinkles.css.ts";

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

export const checklistList = style([
  sprinkles({ display: "flex", flexDirection: "column" }),
  { gap: "8px", margin: 0, paddingLeft: "18px" },
]);

export const emptyGuideContainer = style({
  width: "100%",
  maxWidth: "880px",
  margin: "0 auto",
  display: "flex",
  flexDirection: "column",
  gap: "16px",
});

export const emptyHero = style([
  sprinkles({ display: "flex", flexDirection: "column", alignItems: "center" }),
  { gap: "10px", textAlign: "center", padding: "8px 0 4px" },
]);

export const emptyTitle = style([
  sprinkles({ color: "textPrimary", display: "flex", alignItems: "center" }),
  { gap: "8px", fontSize: "22px", lineHeight: "1.3", fontWeight: 600 },
]);

export const emptySubtitle = style([
  sprinkles({ color: "textSecondary" }),
  { fontSize: "14px", lineHeight: "1.6", maxWidth: "600px" },
]);

export const capabilityTagRow = style([
  sprinkles({ display: "flex", alignItems: "center", justifyContent: "center" }),
  { gap: "8px", flexWrap: "wrap" },
]);

export const emptyCardsDesktop = style({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: "16px",
  alignItems: "stretch",
});

export const emptyCardsMobile = style([
  sprinkles({ display: "flex", flexDirection: "column" }),
  { gap: "12px" },
]);

export const emptyCard = style([
  sprinkles({ borderRadius: "base", background: "card" }),
  {
    padding: "16px",
    border: `1px solid ${appVars.border.divider}`,
    display: "flex",
    flexDirection: "column",
    gap: "12px",
    minWidth: 0,
  },
]);

export const emptyCardTitle = style([
  sprinkles({ color: "textPrimary" }),
  { fontSize: "15px", lineHeight: "1.4", fontWeight: 600 },
]);

export const emptyItemList = style([
  sprinkles({ display: "flex", flexDirection: "column" }),
  { gap: "12px", margin: 0, padding: 0, listStyle: "none" },
]);

export const emptyItemRow = style([
  sprinkles({ display: "flex", alignItems: "flex-start" }),
  { gap: "8px", flexWrap: "wrap" },
]);

export const emptyItemText = style([
  sprinkles({ display: "flex", flexDirection: "column" }),
  { gap: "2px", minWidth: 0, flex: "1 1 200px" },
]);

export const emptyItemHint = style([
  sprinkles({ color: "textTertiary" }),
  { fontSize: "12px", lineHeight: "1.5" },
]);

export const noticeText = style([
  sprinkles({ color: "textTertiary" }),
  { fontSize: "12px", lineHeight: "1.5" },
]);

export const emptyActions = style([
  sprinkles({ display: "flex", alignItems: "center", justifyContent: "center" }),
  { gap: "12px", flexWrap: "wrap" },
]);

export const emptyFooterNote = style([
  sprinkles({ display: "flex", flexDirection: "column", alignItems: "center" }),
  {
    gap: "4px",
    textAlign: "center",
    padding: "10px 12px",
    borderTop: `1px solid ${appVars.border.divider}`,
  },
]);

export const formFieldHint = style([
  sprinkles({ color: "textTertiary" }),
  { fontSize: "12px", lineHeight: "1.5", marginTop: "4px" },
]);

export const formFieldStack = style([
  sprinkles({ display: "flex", flexDirection: "column" }),
  { width: "100%" },
]);

export const labelWithTip = style([
  sprinkles({ display: "inline-flex", alignItems: "center" }),
  { gap: "4px" },
]);
