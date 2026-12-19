import { style } from "@vanilla-extract/css";

export const rhythmSectionHeader = style({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  flexWrap: "wrap",
  gap: "8px",
  marginBottom: "8px",
});

export const rhythmMobileCell = style({
  display: "flex",
  flexDirection: "column",
  gap: "2px",
  minWidth: 0,
});

export const rhythmMobileTitle = style({
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

export const rhythmMobileSub = style({
  fontSize: "12px",
  opacity: 0.65,
});
