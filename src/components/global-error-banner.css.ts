import { style } from "@vanilla-extract/css";
import { sprinkles } from "@ledger/theme/sprinkles.css.ts";

export const banner = style([
  sprinkles({
    display: "flex",
    alignItems: "flex-start",
  }),
  {
    position: "fixed",
    top: "calc(env(safe-area-inset-top, 0px) + 12px)",
    right: "12px",
    left: "auto",
    zIndex: 3000,
    gap: "8px",
    maxWidth: "min(420px, calc(100vw - 24px))",
    padding: "10px 12px",
    borderRadius: "8px",
    boxShadow: "0 6px 24px rgba(0, 0, 0, 0.28)",
    fontSize: "12px",
    lineHeight: 1.4,
    background: "var(--error-color)",
    color: "#fff",
  },
]);

export const text = style({
  flex: 1,
  minWidth: 0,
  overflow: "hidden",
  userSelect: "text",
});

export const textCollapsed = style({
  display: "-webkit-box",
  WebkitLineClamp: 2,
  WebkitBoxOrient: "vertical",
  textOverflow: "ellipsis",
});

export const textExpanded = style({
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
});

export const actions = style({
  display: "flex",
  flexShrink: 0,
  gap: "2px",
});

export const closeButton = style({
  flexShrink: 0,
});
