import { colorScheme } from "nsh";
import type { Theme } from "../../../packages/theme/src/theme";

export type { Theme };
export {
  KIND_SEMANTIC_COLORS,
  PNL_COLORS,
  SEMANTIC_COLOR_KINDS,
  kindSemanticColor,
  pnlSemanticColor,
  type SemanticColor,
} from "../../../packages/theme/src/semantic-colors";

export function isDarkColorScheme(): boolean {
  return colorScheme() === "dark";
}

export function activeTheme(): Theme {
  return isDarkColorScheme() ? "dark" : "light";
}
