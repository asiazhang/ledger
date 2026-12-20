import { globalStyle } from "@vanilla-extract/css";
import { appVars } from "@ledger/theme/app-theme.css.ts";

export const TRANSACTION_CARD_LIST_CLASS = "transaction-card-list";

export const TRANSACTION_CARD_CLASS = "transaction-card";

export const CARD_MENU_CLASS = "transaction-card-menu";

globalStyle(`.${TRANSACTION_CARD_LIST_CLASS}`, {
  display: "flex",
  flexDirection: "column",
  gap: "6px",
});

globalStyle(`.${TRANSACTION_CARD_CLASS}`, {
  display: "flex",
  flexDirection: "column",
  gap: "3px",
  padding: "8px 12px",
  borderRadius: appVars.radius.base,
  background: appVars.background.card,
  border: `1px solid ${appVars.border.border}`,
});

globalStyle(`.${TRANSACTION_CARD_CLASS}:focus-visible`, {
  outline: "2px solid var(--tx-accent-hover, currentColor)",
  outlineOffset: "2px",
});

globalStyle(`.${TRANSACTION_CARD_CLASS} .transaction-card-main`, {
  display: "flex",
  alignItems: "center",
  gap: "8px",
  minWidth: 0,
});

globalStyle(`.${TRANSACTION_CARD_CLASS} .transaction-card-title`, {
  display: "flex",
  alignItems: "center",
  gap: "6px",
  flex: "1 1 auto",
  minWidth: 0,
  fontSize: "14px",
  fontWeight: 600,
  whiteSpace: "nowrap",
  overflow: "hidden",
});

globalStyle(`.${TRANSACTION_CARD_CLASS} .transaction-card-title > *`, {
  flexShrink: 1,
  minWidth: 0,
});

globalStyle(`.${TRANSACTION_CARD_CLASS} .transaction-card-amount`, {
  flex: "none",
  marginLeft: "auto",
  whiteSpace: "nowrap",
  fontSize: "16px",
  fontWeight: 600,
  fontVariantNumeric: "tabular-nums",
});

globalStyle(`.${TRANSACTION_CARD_CLASS} .${CARD_MENU_CLASS}`, {
  flex: "none",
});

globalStyle(`.${TRANSACTION_CARD_CLASS} .transaction-card-aux`, {
  display: "flex",
  alignItems: "center",
  flexWrap: "wrap",
  columnGap: "6px",
  rowGap: "2px",
  minWidth: 0,
  fontSize: "12px",
  color: appVars.text.secondary,
});

globalStyle(`.${TRANSACTION_CARD_CLASS} .transaction-card-aux-link`, {
  display: "inline-flex",
  alignItems: "center",
  gap: "6px",
  minWidth: 0,
  maxWidth: "100%",
});

globalStyle(`.${TRANSACTION_CARD_CLASS} .transaction-card-aux-link > *`, {
  flexShrink: 1,
  minWidth: 0,
});

globalStyle(`.${TRANSACTION_CARD_CLASS} .transaction-card-date`, {
  fontSize: "12px",
  color: appVars.text.secondary,
  fontVariantNumeric: "tabular-nums",
  flex: "none",
});

globalStyle(`.${TRANSACTION_CARD_CLASS} .transaction-card-row`, {
  display: "flex",
  alignItems: "center",
  gap: "6px",
  minWidth: 0,
  fontSize: "13px",
  whiteSpace: "nowrap",
  overflow: "hidden",
});

globalStyle(`.${TRANSACTION_CARD_CLASS} .transaction-card-purchase`, {
  whiteSpace: "normal",
});

globalStyle(
  `.${TRANSACTION_CARD_CLASS} .transaction-card-category, .${TRANSACTION_CARD_CLASS} .merchant-link, .${TRANSACTION_CARD_CLASS} .merchant-placeholder, .${TRANSACTION_CARD_CLASS} .account-link, .${TRANSACTION_CARD_CLASS} .account-placeholder, .${TRANSACTION_CARD_CLASS} .transaction-card-convert-symbol, .${TRANSACTION_CARD_CLASS} .source-link, .${TRANSACTION_CARD_CLASS} .source-name`,
  {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
);

globalStyle(`.${TRANSACTION_CARD_CLASS} .transaction-card-note`, {
  display: "-webkit-box",
  WebkitLineClamp: 2,
  WebkitBoxOrient: "vertical",
  overflow: "hidden",
  fontSize: "13px",
  color: appVars.text.secondary,
  overflowWrap: "anywhere",
});

globalStyle(`.${TRANSACTION_CARD_CLASS} .transaction-card-row > *`, {
  flexShrink: 1,
  minWidth: 0,
});

globalStyle(`.${TRANSACTION_CARD_CLASS} .transaction-card-empty`, {
  color: appVars.text.tertiary,
});

globalStyle(`.${TRANSACTION_CARD_CLASS} .transaction-card-join`, {
  color: appVars.text.tertiary,
  flex: "none",
});
