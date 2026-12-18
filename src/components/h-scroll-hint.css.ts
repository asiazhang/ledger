import { globalStyle } from "@vanilla-extract/css";

export const H_OVERFLOW_HOST_CLASS = "h-overflow-host";

export const H_OVERFLOW_FADE_CLASS = "h-overflow-fade";

export const H_OVERFLOW_TABS_CLASS = "h-overflow-host--tabs";

globalStyle(`.${H_OVERFLOW_HOST_CLASS}`, {
  position: "relative",
});

globalStyle(`.${H_OVERFLOW_HOST_CLASS}::after`, {
  content: `""`,
  position: "absolute",
  top: 0,
  right: 0,
  bottom: 0,
  width: "36px",
  zIndex: 2,
  pointerEvents: "none",
  opacity: 0,
  transition: "opacity 0.15s",
  background:
    "linear-gradient(to right, rgba(127,127,127,0), rgba(127,127,127,0.28) 70%, rgba(127,127,127,0.38))",
});

globalStyle(`.${H_OVERFLOW_HOST_CLASS}.${H_OVERFLOW_FADE_CLASS}::after`, {
  opacity: 1,
});

globalStyle(`.${H_OVERFLOW_TABS_CLASS}::after`, {
  height: "44px",
  bottom: "auto",
});
