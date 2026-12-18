import { globalStyle } from "@vanilla-extract/css";

export const SCHEDULED_PANE_CARD_CLASS = "scheduled-pane-card";

globalStyle(`.${SCHEDULED_PANE_CARD_CLASS} .n-card-header`, {
  flexWrap: "wrap",
  rowGap: "8px",
});

globalStyle(`.${SCHEDULED_PANE_CARD_CLASS} .n-card-header__main`, {
  minWidth: 0,
});
