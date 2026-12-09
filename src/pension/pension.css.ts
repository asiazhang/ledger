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

export const comparisonBars = style({
  display: "flex",
  flexDirection: "column",
  gap: "10px",
});

export const comparisonRow = style({
  display: "flex",
  flexDirection: "column",
  gap: "4px",
});

export const comparisonHeader = style([
  sprinkles({ display: "flex", alignItems: "center", justifyContent: "space-between" }),
  { gap: "8px", fontSize: "12px" },
]);

export const barTrack = style([
  sprinkles({ borderRadius: "base", background: "card" }),
  {
    height: "14px",
    width: "100%",
    overflow: "hidden",
    display: "flex",
    border: `1px solid ${appVars.border.divider}`,
  },
]);

export const barFillPrimary = style({
  height: "100%",
  background: "#18a058",
  transition: "width 0.2s ease",
});

export const barFillSecondary = style({
  height: "100%",
  background: "#2080f0",
  transition: "width 0.2s ease",
});

export const barFillAccent = style({
  height: "100%",
  background: "#f0a020",
  transition: "width 0.2s ease",
});

export const barFillMuted = style({
  height: "100%",
  background: appVars.text.tertiary,
  opacity: 0.45,
  transition: "width 0.2s ease",
});

export const scaleZones = style({
  display: "grid",
  gridTemplateColumns: "55fr 15fr 30fr",
  borderRadius: "4px",
  overflow: "hidden",
  border: `1px solid ${appVars.border.divider}`,
  fontSize: "11px",
  textAlign: "center",
});

export const scaleZoneTight = style({
  padding: "4px 6px",
  background: "rgba(208, 48, 80, 0.1)",
  color: "#d03050",
});

export const scaleZoneBalanced = style({
  padding: "4px 6px",
  background: "rgba(240, 160, 32, 0.12)",
  color: "#d98218",
});

export const scaleZoneComfortable = style({
  padding: "4px 6px",
  background: "rgba(24, 160, 88, 0.12)",
  color: "#18a058",
});
