import { style } from "@vanilla-extract/css";
import { sprinkles } from "@ledger/theme/sprinkles.css.ts";
import { appVars } from "@ledger/theme/app-theme.css.ts";

export const statsCard = style([
  sprinkles({ display: "flex", flexDirection: "column" }),
  {
    height: "100%",
    boxSizing: "border-box",
  },
]);

export const statsLabel = style([
  sprinkles({ display: "inline-flex", alignItems: "center" }),
  { gap: "4px" },
]);

export const statsValue = style({
  color: appVars.text.primary,
  fontSize: "20px",
});
