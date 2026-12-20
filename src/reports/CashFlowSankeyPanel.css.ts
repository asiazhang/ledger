import { style } from "@vanilla-extract/css";

export const sankeyScroll = style({
  width: "100%",
  overflowX: "auto",
});

export const sankeySvg = style({
  display: "block",
  width: "100%",
  minWidth: "640px",
  height: "auto",
});

export const sankeyNodeGroup = style({
  outline: "none",
  transition: "opacity 160ms ease",
});

export const sankeyDrillable = style({
  cursor: "pointer",
});

export const sankeyLink = style({
  transition: "fill-opacity 160ms ease",
});

export const sankeyDetailBar = style({
  minHeight: "22px",
  marginTop: "6px",
  fontSize: "12px",
  display: "flex",
  alignItems: "center",
  gap: "8px",
  flexWrap: "wrap",
});

export const sankeyMobileColumns = style({
  display: "flex",
  flexDirection: "column",
  gap: "16px",
});

export const sankeyMobileList = style({
  display: "flex",
  flexDirection: "column",
  gap: "6px",
});

export const sankeyMobileRow = style({
  display: "flex",
  flexDirection: "column",
  gap: "4px",
  padding: "8px 10px",
  borderRadius: "6px",
  minHeight: "44px",
  border: "none",
  background: "transparent",
  textAlign: "left",
  width: "100%",
  color: "inherit",
  font: "inherit",
});

export const sankeyMobileRowHead = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "8px",
  fontSize: "13px",
});

export const sankeyMobileTrack = style({
  height: "6px",
  width: "100%",
  borderRadius: "999px",
  overflow: "hidden",
});

export const sankeyMobileFill = style({
  height: "100%",
  borderRadius: "999px",
});
