import { globalStyle } from "@vanilla-extract/css";

export const SCHEDULED_PANE_CARD_CLASS = "scheduled-pane-card";
export const SCHEDULED_PANE_FLOW_STACK_CLASS = "scheduled-pane-flow-stack";

globalStyle(`.${SCHEDULED_PANE_FLOW_STACK_CLASS}`, {
  display: "flex",
  flexDirection: "column",
  gap: "16px",
});

globalStyle(`.${SCHEDULED_PANE_CARD_CLASS} .n-card-header`, {
  flexWrap: "wrap",
  rowGap: "8px",
  columnGap: "12px",
});

globalStyle(`.${SCHEDULED_PANE_CARD_CLASS} .n-card-header__main`, {
  minWidth: 0,
  maxWidth: "100%",
  whiteSpace: "nowrap",
  flex: "1 0 auto",
});

globalStyle(`.${SCHEDULED_PANE_CARD_CLASS} .n-card-header__extra`, {
  minWidth: 0,
  maxWidth: "100%",
  flexWrap: "wrap",
  rowGap: "8px",
});

globalStyle(`.${SCHEDULED_PANE_CARD_CLASS} .n-card-header__extra > .n-space`, {
  maxWidth: "100%",
  minWidth: 0,
});

globalStyle(`.${SCHEDULED_PANE_CARD_CLASS} .n-card-header__extra > .n-space > div`, {
  maxWidth: "100%",
  minWidth: 0,
});

globalStyle(`.${SCHEDULED_PANE_CARD_CLASS} .n-card-header__extra .n-button-group`, {
  maxWidth: "100%",
  overflowX: "auto",
  flexWrap: "nowrap",
});
