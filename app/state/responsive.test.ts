import { expect, open, test } from "nsh/test";

test("isTouchUi and touchControlHeight cover desktop wide, narrowed viewport, and non-desktop wide platform", async () => {
  const desktopWide = await open("./ResponsiveTestApp.tsx", {
    locale: "zh-Hans",
    platform: "linux",
    width: 1200,
    height: 760,
  });
  await desktopWide.waitFor("id:responsive-probe");
  expect(desktopWide.texts("id:is-touch-ui")).toEqual(["false"]);
  expect(desktopWide.texts("id:touch-height-h8")).toEqual(["h-8"]);
  expect(desktopWide.texts("id:touch-height-h7")).toEqual(["h-7"]);

  await desktopWide.setViewport(839, 760);
  await desktopWide.waitUntil(() => desktopWide.texts("id:is-touch-ui")[0] === "true");
  expect(desktopWide.texts("id:touch-height-h8")).toEqual(["min-h-12 py-1"]);
  expect(desktopWide.texts("id:touch-height-h7")).toEqual(["min-h-12 py-1"]);

  await desktopWide.setViewport(840, 760);
  await desktopWide.waitUntil(() => desktopWide.texts("id:is-touch-ui")[0] === "false");
  expect(desktopWide.texts("id:touch-height-h8")).toEqual(["h-8"]);

  const androidWide = await open("./ResponsiveTestApp.tsx", {
    locale: "zh-Hans",
    platform: "android",
    width: 1024,
    height: 768,
  });
  await androidWide.waitFor("id:responsive-probe");
  expect(androidWide.texts("id:is-touch-ui")).toEqual(["true"]);
  expect(androidWide.texts("id:touch-height-h8")).toEqual(["min-h-12 py-1"]);
  expect(androidWide.texts("id:touch-height-h7")).toEqual(["min-h-12 py-1"]);
});
