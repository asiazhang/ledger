import { describe, expect, it } from "bun:test";
import { scanNshUiSource } from "./check-nsh-ui-guards.ts";

describe("check-nsh-ui-guards", () => {
  it("allows fixed-height nsh/base Button with explicit alignment", () => {
    const src = [
      'import { Button } from "nsh/base";',
      "export function Demo(active: boolean) {",
      "  return (",
      "    <>",
      '      <Button class="h-8 px-3 rounded-[6px] items-center justify-center" />',
      '      <Button class="h-7 px-2 flex-row items-center justify-between" />',
      '      <Button class="h-8 px-3 items-start justify-start" />',
      '      <Button class={`h-8 px-3 items-center justify-center ${active ? "bg-primary" : "bg-card"}`} />',
      '      <Button class="px-2 py-1 rounded-[6px]" />',
      "    </>",
      "  );",
      "}",
    ].join("\n");
    expect(scanNshUiSource("apps/nsh-ui/Demo.tsx", src)).toEqual([]);
  });

  it("ignores Button components not imported from nsh/base", () => {
    const src = [
      'import { Button } from "./localButton";',
      'export const Demo = () => <Button class="h-8 px-3" />;',
    ].join("\n");
    expect(scanNshUiSource("apps/nsh-ui/Demo.tsx", src)).toEqual([]);
  });

  it("flags fixed-height Button missing items-center or justify-center even after >= in props", () => {
    const src = [
      'import { Button } from "nsh/base";',
      "export function Demo(page: number, total: number, selected: boolean) {",
      "  return (",
      "    <>",
      '      <Button disabled={page >= total} class="h-7 px-2.5 rounded-[6px] border" />',
      '      <Button class="h-7 px-2 flex-row items-center gap-1" />',
      '      <Button class="h-7 px-2 justify-center" />',
      '      <Button class={`h-7 px-2 ${selected ? "items-center justify-center bg-primary" : "bg-card"}`} />',
      '      <Button class="size-8 rounded-full" />',
      "    </>",
      "  );",
      "}",
    ].join("\n");
    const violations = scanNshUiSource("apps/nsh-ui/Demo.tsx", src);
    expect(violations.length).toBe(5);
    expect(violations.map((v) => v.line)).toEqual([5, 6, 7, 8, 9]);
    expect(violations[0].detail).toContain("items-center / justify-center");
    expect(violations[1].detail).toContain("justify-center");
    expect(violations[2].detail).toContain("items-center");
  });

  it("flags currentRoute().name inside reactive JSX props or children while allowing event handlers", () => {
    const src = [
      'import { View, Text } from "nsh";',
      'import { currentRoute, currentRouteName } from "./state/router";',
      "export function Demo() {",
      "  return (",
      "    <View>",
      "      <RouteContent routeName={() => currentRoute().name} />",
      '      <Text class={currentRoute().name === "dashboard" ? "font-bold" : ""}>{currentRouteName()}</Text>',
      '      <View onPress={() => { if (currentRoute().name === "dashboard") return; }} />',
      "      {() => currentRoute().name}",
      "    </View>",
      "  );",
      "}",
    ].join("\n");
    const violations = scanNshUiSource("apps/nsh-ui/Demo.tsx", src);
    expect(violations.map((v) => v.rule)).toEqual([
      "route-name-derived",
      "route-name-derived",
      "route-name-derived",
    ]);
    expect(violations.map((v) => v.line)).toEqual([6, 7, 9]);
  });
});
