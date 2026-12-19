import { style } from "@vanilla-extract/css";
import { appVars } from "@ledger/theme/app-theme.css.ts";
import { sprinkles } from "@ledger/theme/sprinkles.css.ts";
import { INFO_COLOR_FALLBACK, withAlpha } from "@ledger/theme/design-tokens";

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

export const headerSpacer = style({
  marginLeft: "auto",
});

export const wizardLayoutDesktop = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1.35fr) minmax(300px, 0.65fr)",
  gap: "16px",
  alignItems: "start",
  "@media": {
    "(max-width: 1100px)": {
      display: "flex",
      flexDirection: "column",
    },
  },
});

export const wizardStepsScroll = style({
  overflowX: "auto",
  maxWidth: "100%",
});

export const wizardLayoutMobile = style([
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
  "@media": {
    "(max-width: 1100px)": {
      position: "static",
    },
  },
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

export const kpiGridDesktop = style({
  display: "grid",
  gridTemplateColumns: "repeat(4, minmax(0, 1fr))",
  gap: "12px",
});

export const kpiGridMobile = style({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: "10px",
});

export const kpiCard = style([
  sprinkles({ borderRadius: "base", background: "card" }),
  {
    padding: "14px 16px",
    border: `1px solid ${appVars.border.divider}`,
    display: "flex",
    flexDirection: "column",
    gap: "6px",
    minWidth: 0,
  },
]);

export const kpiHeaderRow = style([
  sprinkles({ display: "flex", alignItems: "center", justifyContent: "space-between" }),
  { gap: "8px", flexWrap: "wrap" },
]);

export const kpiHeaderTitle = style({
  flexShrink: 0,
});

export const kpiValue = style([
  sprinkles({ color: "textPrimary" }),
  {
    fontSize: "24px",
    lineHeight: "1.25",
    fontWeight: 600,
    fontVariantNumeric: "tabular-nums",
    wordBreak: "break-word",
  },
]);

export const kpiValueSuccess = style({
  fontSize: "24px",
  lineHeight: "1.25",
  fontWeight: 600,
  fontVariantNumeric: "tabular-nums",
  color: "#18a058",
});

export const kpiValueWarning = style({
  fontSize: "24px",
  lineHeight: "1.25",
  fontWeight: 600,
  fontVariantNumeric: "tabular-nums",
  color: "#d98218",
});

export const kpiSub = style([
  sprinkles({ color: "textTertiary" }),
  { fontSize: "12px", lineHeight: "1.4" },
]);

export const dashboardGridDesktop = style({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: "16px",
  alignItems: "stretch",
});

export const dashboardGridMobile = style([
  sprinkles({ display: "flex", flexDirection: "column" }),
  { gap: "16px" },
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
  {
    fontSize: "26px",
    lineHeight: "1.2",
    fontWeight: 600,
    marginTop: "4px",
    fontVariantNumeric: "tabular-nums",
  },
]);

export const metricRow = style([
  sprinkles({ display: "flex", alignItems: "center", justifyContent: "space-between" }),
  {
    gap: "12px",
    padding: "6px 0",
    borderBottom: `1px solid ${appVars.border.divider}`,
    fontVariantNumeric: "tabular-nums",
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

export const fieldErrorText = style({
  fontSize: "12px",
  lineHeight: "1.4",
  color: "#d03050",
});

export const fieldStack = style([
  sprinkles({ display: "flex", flexDirection: "column" }),
  { width: "100%", gap: "4px" },
]);

export const fullWidthControl = style({
  width: "100%",
});

export const legLabelGroup = style([
  sprinkles({ display: "inline-flex", alignItems: "center" }),
  { gap: "6px", minWidth: 0 },
]);

export const breakdownHeaderRow = style([
  sprinkles({ color: "textTertiary" }),
  {
    display: "grid",
    gridTemplateColumns: "minmax(0, 1fr) auto 58px",
    gap: "10px",
    alignItems: "center",
    fontSize: "12px",
    paddingBottom: "4px",
    borderBottom: `1px solid ${appVars.border.divider}`,
  },
]);

export const breakdownRow = style({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) auto 58px",
  gap: "10px",
  alignItems: "center",
  padding: "8px 0",
  borderBottom: `1px solid ${appVars.border.divider}`,
  fontVariantNumeric: "tabular-nums",
});

export const breakdownAmountStack = style({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-end",
  gap: "2px",
});

export const breakdownAmountSub = style([
  sprinkles({ color: "textTertiary" }),
  { fontSize: "11px", lineHeight: "1.3" },
]);

export const breakdownShareCell = style({
  display: "flex",
  justifyContent: "flex-end",
});

export const breakdownHeaderRight = style({
  textAlign: "right",
});

export const tipTriggerButton = style([
  sprinkles({ color: "textTertiary" }),
  {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    border: "none",
    background: "transparent",
    padding: "2px",
    cursor: "pointer",
    lineHeight: 1,
  },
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
  { gap: "8px", flexWrap: "wrap", justifyContent: "flex-end" },
]);

export const comparisonBars = style({
  display: "flex",
  flexDirection: "column",
  gap: "12px",
});

export const comparisonRow = style({
  display: "flex",
  flexDirection: "column",
  gap: "4px",
});

export const comparisonHeader = style([
  sprinkles({ display: "flex", alignItems: "center", justifyContent: "space-between" }),
  { gap: "8px", fontSize: "12px", fontVariantNumeric: "tabular-nums" },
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

export const stackedBarTrack = style([
  sprinkles({ borderRadius: "base", background: "card" }),
  {
    height: "18px",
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
  background: INFO_COLOR_FALLBACK,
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

export const legendRow = style([
  sprinkles({ display: "flex", alignItems: "center" }),
  { gap: "12px", flexWrap: "wrap", fontSize: "12px" },
]);

export const legendItem = style([
  sprinkles({ display: "flex", alignItems: "center", color: "textSecondary" }),
  { gap: "6px" },
]);

export const legendDotPrimary = style({
  width: "8px",
  height: "8px",
  borderRadius: "999px",
  background: "#18a058",
  flexShrink: 0,
});

export const legendDotSecondary = style({
  width: "8px",
  height: "8px",
  borderRadius: "999px",
  background: INFO_COLOR_FALLBACK,
  flexShrink: 0,
});

export const legendDotAccent = style({
  width: "8px",
  height: "8px",
  borderRadius: "999px",
  background: "#f0a020",
  flexShrink: 0,
});

export const legendDotMuted = style({
  width: "8px",
  height: "8px",
  borderRadius: "999px",
  background: appVars.text.tertiary,
  opacity: 0.55,
  flexShrink: 0,
});

export const scaleWrapper = style({
  display: "flex",
  flexDirection: "column",
  gap: "6px",
});

export const scaleMarkerLayer = style({
  position: "relative",
  height: "24px",
  width: "100%",
});

export const scaleMarker = style({
  position: "absolute",
  top: 0,
  transform: "translateX(-50%)",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  whiteSpace: "nowrap",
});

export const scaleMarkerBadgeBasic = style({
  padding: "1px 6px",
  borderRadius: "999px",
  fontSize: "11px",
  fontWeight: 600,
  background: withAlpha(INFO_COLOR_FALLBACK, 0.14),
  color: INFO_COLOR_FALLBACK,
  border: `1px solid ${withAlpha(INFO_COLOR_FALLBACK, 0.35)}`,
});

export const scaleMarkerBadgeTotal = style({
  padding: "1px 6px",
  borderRadius: "999px",
  fontSize: "11px",
  fontWeight: 600,
  background: "rgba(24, 160, 88, 0.14)",
  color: "#18a058",
  border: "1px solid rgba(24, 160, 88, 0.35)",
});

export const scaleZones = style({
  display: "grid",
  gridTemplateColumns: "55fr 15fr 30fr",
  borderRadius: "6px",
  overflow: "hidden",
  border: `1px solid ${appVars.border.divider}`,
  fontSize: "11px",
  textAlign: "center",
});

export const scaleZoneTight = style({
  padding: "6px 6px",
  background: "rgba(208, 48, 80, 0.1)",
  color: "#d03050",
});

export const scaleZoneBalanced = style({
  padding: "6px 6px",
  background: "rgba(240, 160, 32, 0.12)",
  color: "#d98218",
});

export const scaleZoneComfortable = style({
  padding: "6px 6px",
  background: "rgba(24, 160, 88, 0.12)",
  color: "#18a058",
});

export const milestoneGridDesktop = style({
  display: "grid",
  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
  gap: "12px",
});

export const milestoneGridTwoCol = style({
  display: "grid",
  gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
  gap: "12px",
});

export const milestoneGridMobile = style([
  sprinkles({ display: "flex", flexDirection: "column" }),
  { gap: "10px" },
]);

export const milestoneCard = style([
  sprinkles({ borderRadius: "base", background: "body" }),
  {
    padding: "12px 14px",
    border: `1px solid ${appVars.border.divider}`,
    display: "flex",
    flexDirection: "column",
    gap: "8px",
  },
]);

export const milestoneFlow = style([
  sprinkles({ display: "flex", alignItems: "center", justifyContent: "space-between" }),
  { gap: "10px", fontVariantNumeric: "tabular-nums" },
]);

export const milestoneColumn = style({
  display: "flex",
  flexDirection: "column",
  gap: "2px",
  minWidth: 0,
});

export const milestoneValue = style([
  sprinkles({ color: "textPrimary" }),
  { fontSize: "16px", fontWeight: 600, fontVariantNumeric: "tabular-nums" },
]);

export const milestoneArrow = style([
  sprinkles({ color: "textTertiary" }),
  { fontSize: "16px", flexShrink: 0 },
]);

export const wizardFooterBar = style([
  sprinkles({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: "base",
    background: "card",
  }),
  {
    padding: "12px 16px",
    border: `1px solid ${appVars.border.divider}`,
    gap: "12px",
    flexWrap: "wrap",
  },
]);

export const wizardMobilePreviewBar = style([
  sprinkles({
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    borderRadius: "base",
    background: "card",
  }),
  {
    padding: "10px 14px",
    border: `1px solid ${appVars.border.divider}`,
    gap: "12px",
    flexWrap: "wrap",
    fontVariantNumeric: "tabular-nums",
  },
]);

export const reviewSummaryGrid = style({
  display: "grid",
  gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
  gap: "12px",
});

export const reviewSummaryItem = style([
  sprinkles({ borderRadius: "base", background: "body" }),
  {
    padding: "12px 14px",
    border: `1px solid ${appVars.border.divider}`,
    display: "flex",
    flexDirection: "column",
    gap: "8px",
    justifyContent: "space-between",
  },
]);

export const summaryLinkRow = style([
  sprinkles({ display: "flex", alignItems: "center", justifyContent: "space-between" }),
  { gap: "8px" },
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
  { fontSize: "14px", lineHeight: "1.6", maxWidth: "560px" },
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
