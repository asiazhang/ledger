import { globalStyle } from "@vanilla-extract/css";

export const SCHEDULED_SWITCH_ROW_CLASS = "scheduled-switch-row";

globalStyle(`.${SCHEDULED_SWITCH_ROW_CLASS}`, {
  display: "flex",
  alignItems: "center",
  gap: "12px",
  minHeight: "48px",
  cursor: "pointer",
});
