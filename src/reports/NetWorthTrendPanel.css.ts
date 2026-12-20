import { style } from "@vanilla-extract/css";

export const nwHeader = style({
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  gap: "8px",
});

export const nwControls = style({
  marginBottom: "10px",
});

export const nwNotices = style({
  display: "flex",
  flexDirection: "column",
  gap: "8px",
  marginBottom: "10px",
});

export const nwChartWrap = style({
  height: "300px",
  position: "relative",
});
