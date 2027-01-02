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
    expect(scanNshUiSource("app/Demo.tsx", src)).toEqual([]);
  });

  it("ignores Button components not imported from nsh/base", () => {
    const src = [
      'import { Button } from "./localButton";',
      'export const Demo = () => <Button class="h-8 px-3" />;',
    ].join("\n");
    expect(scanNshUiSource("app/Demo.tsx", src)).toEqual([]);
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
    const violations = scanNshUiSource("app/Demo.tsx", src);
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
    const violations = scanNshUiSource("app/Demo.tsx", src);
    expect(violations.map((v) => v.rule)).toEqual([
      "route-name-derived",
      "route-name-derived",
      "route-name-derived",
    ]);
    expect(violations.map((v) => v.line)).toEqual([6, 7, 9]);
  });

  it("flags mobile-reachable AppDialog card child bypassing ModalCard or modalCardClass with raw w-[...px]", () => {
    const src = [
      'import { View, Text } from "nsh";',
      'import { AppDialog, ModalCard } from "../components";',
      'import { modalCardClass, modalCardStyle } from "../state/responsive";',
      "export function Demo(open: () => boolean, onOpenChange: (v: boolean) => void) {",
      "  return (",
      "    <>",
      '      <AppDialog name="ok-card" open={open} onOpenChange={onOpenChange}>',
      '        <ModalCard width={420} contentClass="p-5"><Text>ok</Text></ModalCard>',
      "      </AppDialog>",
      '      <AppDialog name="ok-class" open={open} onOpenChange={onOpenChange}>',
      '        <View class={modalCardClass("w-[520px]")} style={modalCardStyle(520)}><Text>ok</Text></View>',
      "      </AppDialog>",
      '      <AppDialog name="ok-template" open={open} onOpenChange={onOpenChange}>',
      '        <View class={`${modalCardClass("w-[400px]")} p-5 gap-3`}><Text>ok</Text></View>',
      "      </AppDialog>",
      '      <AppDialog name="bad-raw" open={open} onOpenChange={onOpenChange}>',
      '        <View class="w-[380px] rounded-[12px] bg-card p-5"><Text>bad</Text></View>',
      "      </AppDialog>",
      '      <AppDialog name="bad-outside-seam" open={open} onOpenChange={onOpenChange}>',
      "        <View class={`${modalCardClass()} w-[400px] p-5`}><Text>bad</Text></View>",
      "      </AppDialog>",
      "    </>",
      "  );",
      "}",
    ].join("\n");
    const violations = scanNshUiSource("app/views/demo/DemoModal.tsx", src);
    expect(violations.map((v) => v.rule)).toEqual(["dialog-fixed-width", "dialog-fixed-width"]);
    expect(violations.map((v) => v.line)).toEqual([17, 20]);
  });

  it("traverses transparent JSX wrappers inside AppDialog for dialog-fixed-width", () => {
    const src = [
      'import { Fragment, If, Show, View } from "nsh";',
      'import { AppDialog, ModalCard } from "../components";',
      "export function Demo(open: () => boolean, cond: boolean, onOpenChange: (v: boolean) => void) {",
      "  return (",
      '    <AppDialog name="wrapped" open={open} onOpenChange={onOpenChange}>',
      "      <If when={cond}>",
      "        <ModalCard width={420}><View /></ModalCard>",
      "      </If>",
      "      <If when={cond}>",
      '        <View class="w-[420px] rounded-[12px] bg-card" />',
      "      </If>",
      '      <If when={cond} else={<View class="w-[400px] bg-card" />}>',
      "        <ModalCard width={400}><View /></ModalCard>",
      "      </If>",
      '      <Show when={cond} fallback={<View class="w-[380px] bg-card" />}>',
      "        <ModalCard width={380}><View /></ModalCard>",
      "      </Show>",
      "      <>",
      '        <View class="w-[360px] bg-card" />',
      "      </>",
      "      <Fragment>",
      '        <View class="w-[340px] bg-card" />',
      "      </Fragment>",
      "    </AppDialog>",
      "  );",
      "}",
    ].join("\n");
    const violations = scanNshUiSource("app/views/demo/WrappedModal.tsx", src);
    expect(violations.map((v) => v.rule)).toEqual([
      "dialog-fixed-width",
      "dialog-fixed-width",
      "dialog-fixed-width",
      "dialog-fixed-width",
      "dialog-fixed-width",
    ]);
    expect(violations.map((v) => v.line)).toEqual([10, 12, 15, 19, 22]);
  });

  it("exempts desktop-only WindowCloseModal and ActiveAgentBookSwitchModal from dialog-fixed-width", () => {
    const src = [
      'import { View } from "nsh";',
      'import { AppDialog } from "../components/AppDialog";',
      "export function Demo(open: () => boolean, onOpenChange: (v: boolean) => void) {",
      "  return (",
      '    <AppDialog name="desktop" open={open} onOpenChange={onOpenChange}>',
      '      <View class="w-[380px] rounded-[12px] bg-card p-5" />',
      "    </AppDialog>",
      "  );",
      "}",
    ].join("\n");
    expect(scanNshUiSource("app/shell/WindowCloseModal.tsx", src)).toEqual([]);
    expect(scanNshUiSource("app/shell/ActiveAgentBookSwitchModal.tsx", src)).toEqual([]);
    expect(scanNshUiSource("app/views/ai/AiComposer.tsx", src)).toEqual([]);
    expect(scanNshUiSource("app/shell/OtherModal.tsx", src).map((v) => v.rule)).toEqual([
      "dialog-fixed-width",
    ]);
  });

  it("flags unguarded or backwards-guarded min-w-[>336px] while allowing responsive guards", () => {
    const src = [
      'import { If, View } from "nsh";',
      'import { isMobileTier, isPhoneTier, isTabletPortraitTier } from "../state/responsive";',
      "export function Demo() {",
      "  if (!isPhoneTier()) {",
      '    return <View class="min-w-[420px]" />;',
      "  }",
      "  return (",
      "    <>",
      '      <View class="min-w-[336px]" />',
      '      <View class="min-w-[320px]" />',
      '      <View class={isPhoneTier() ? "w-full" : "flex-1 min-w-[360px]"} />',
      '      <View class={!isMobileTier() ? "min-w-[400px]" : "w-full"} />',
      '      <View class={isTabletPortraitTier() ? "min-w-[380px]" : "w-full"} />',
      '      <If when={!isPhoneTier()}><View class="min-w-[350px]" /></If>',
      '      <If when={isPhoneTier()} else={<View class="min-w-[350px]" />}><View /></If>',
      '      <View class="min-w-[337px]" />',
      '      <View class="flex-1 min-w-[340px]" />',
      '      <View popupClass="min-w-[400px]" />',
      '      <View class={isPhoneTier() ? "min-w-[400px]" : "w-full"} />',
      '      <If when={isPhoneTier()}><View class="min-w-[350px]" /></If>',
      "    </>",
      "  );",
      "}",
    ].join("\n");
    const violations = scanNshUiSource("app/views/demo/DemoTable.tsx", src);
    expect(violations.map((v) => v.rule)).toEqual([
      "unguarded-min-width",
      "unguarded-min-width",
      "unguarded-min-width",
      "unguarded-min-width",
      "unguarded-min-width",
    ]);
    expect(violations.map((v) => v.line)).toEqual([16, 17, 18, 19, 20]);
  });

  it("flags min-w-[>568px] when guarded only by isTabletPortraitTier()", () => {
    const src = [
      'import { If, View } from "nsh";',
      'import { isMobileTier, isTabletPortraitTier, showShortcutHints } from "../state/responsive";',
      "export function Demo() {",
      "  return (",
      "    <>",
      '      <View class={isTabletPortraitTier() ? "min-w-[568px]" : "w-full"} />',
      '      <View class={!isMobileTier() ? "min-w-[650px]" : "w-full"} />',
      '      <View class={showShortcutHints() ? "min-w-[650px]" : "w-full"} />',
      '      <View class={isTabletPortraitTier() ? "min-w-[569px]" : "w-full"} />',
      '      <If when={isTabletPortraitTier()}><View class="min-w-[650px]" /></If>',
      "    </>",
      "  );",
      "}",
    ].join("\n");
    const violations = scanNshUiSource("app/views/demo/TabletWideTable.tsx", src);
    expect(violations.map((v) => v.rule)).toEqual(["unguarded-min-width", "unguarded-min-width"]);
    expect(violations.map((v) => v.line)).toEqual([9, 10]);
  });

  it("exempts desktop-only files from unguarded-min-width", () => {
    const src = [
      'import { View } from "nsh";',
      'export const Demo = () => <View class="min-w-[400px]" />;',
    ].join("\n");
    expect(scanNshUiSource("app/shell/WindowCloseModal.tsx", src)).toEqual([]);
    expect(scanNshUiSource("app/shell/ActiveAgentBookSwitchModal.tsx", src)).toEqual([]);
    expect(scanNshUiSource("app/views/ai/AiComposer.tsx", src)).toEqual([]);
    expect(scanNshUiSource("app/views/demo/Other.tsx", src).map((v) => v.rule)).toEqual([
      "unguarded-min-width",
    ]);
  });

  it("flags bare boolean or literal true showShortcutHints JSX attribute while allowing expressions", () => {
    const src = [
      'import { showShortcutHints } from "../state/responsive";',
      "export function Demo(props: { showShortcutHints?: boolean }) {",
      "  return (",
      "    <>",
      "      <QuickTimeRange showShortcutHints={showShortcutHints()} />",
      "      <QuickTimeRange showShortcutHints={false} />",
      "      <QuickTimeRange showShortcutHints={props.showShortcutHints} />",
      "      <QuickTimeRange showShortcutHints />",
      "      <QuickTimeRange showShortcutHints={true} />",
      "    </>",
      "  );",
      "}",
    ].join("\n");
    const violations = scanNshUiSource("app/views/reports/DemoReports.tsx", src);
    expect(violations.map((v) => v.rule)).toEqual([
      "bare-boolean-shortcut-hints",
      "bare-boolean-shortcut-hints",
    ]);
    expect(violations.map((v) => v.line)).toEqual([8, 9]);
  });

  it("exempts desktop-only files from bare-boolean-shortcut-hints", () => {
    const src = ["export const Demo = () => <QuickTimeRange showShortcutHints />;"].join("\n");
    expect(scanNshUiSource("app/shell/WindowCloseModal.tsx", src)).toEqual([]);
    expect(scanNshUiSource("app/shell/ActiveAgentBookSwitchModal.tsx", src)).toEqual([]);
    expect(scanNshUiSource("app/views/ai/AiComposer.tsx", src)).toEqual([]);
    expect(scanNshUiSource("app/views/reports/Other.tsx", src).map((v) => v.rule)).toEqual([
      "bare-boolean-shortcut-hints",
    ]);
  });

  it("flags Input and inputClass missing placeholder:text-* or placeholderColor", () => {
    const src = [
      'import { Input } from "nsh";',
      'const okCls = "h-8 text-foreground placeholder:text-muted-foreground";',
      'const badCls = "h-8 text-foreground";',
      "export function Demo() {",
      "  return (",
      "    <>",
      '      <Input class="h-8 text-foreground placeholder:text-muted-foreground" />',
      '      <Input class="h-8 text-foreground" style={{ placeholderColor: "#888888" }} />',
      "      <Input class={okCls} />",
      '      <Input class="h-8 text-foreground" />',
      "      <Input class={badCls} />",
      '      <Combobox inputClass="flex-1 text-foreground" />',
      '      <Combobox inputClass="flex-1 text-foreground placeholder:text-muted-foreground" />',
      "    </>",
      "  );",
      "}",
    ].join("\n");
    const violations = scanNshUiSource("app/views/demo/Demo.tsx", src);
    expect(violations.map((v) => [v.rule, v.line])).toEqual([
      ["input-placeholder-color", 10],
      ["input-placeholder-color", 11],
      ["input-placeholder-color", 12],
    ]);
  });

  it("flags h-8 rounded-[8px] controls in app/views, flex-wrap missing content-center, and non-standard DataTable heights", () => {
    const src = [
      'import { Input, View } from "nsh";',
      'import { Button, DataTable } from "nsh/base";',
      'import { ScrollableDataTable } from "../components";',
      "export function Demo() {",
      "  return (",
      "    <>",
      '      <Button class="h-8 px-3 rounded-[6px] items-center justify-center" />',
      '      <Button class="h-8 px-3 rounded-[8px] items-center justify-center" />',
      '      <Input class="h-8 rounded-[8px] placeholder:text-muted-foreground" />',
      '      <View class="flex-1 flex-row flex-wrap items-center gap-1" />',
      '      <View class="flex-1 flex-row flex-wrap items-center content-center gap-1" />',
      "      <DataTable headerHeight={32} rowHeight={36} columns={[]} data={[]} />",
      "      <ScrollableDataTable headerHeight={30} rowHeight={34} columns={[]} data={[]} />",
      "      <ScrollableDataTable headerHeight={32} rowHeight={38} columns={[]} data={[]} />",
      "    </>",
      "  );",
      "}",
    ].join("\n");
    const violations = scanNshUiSource("app/views/demo/Demo.tsx", src);
    expect(violations.map((v) => [v.rule, v.line])).toEqual([
      ["h8-control-radius", 8],
      ["h8-control-radius", 9],
      ["flex-wrap-content-center", 10],
      ["datatable-height-scale", 13],
      ["datatable-height-scale", 13],
      ["datatable-height-scale", 14],
    ]);
  });

  it("flags uncached derived functions and direct array scans inside renderCell while allowing signal/computed reads and event handlers", () => {
    const src = [
      'import { computed, signal, Text } from "nsh";',
      'import { Button, DataTable, type DataTableColumn } from "nsh/base";',
      "export function Demo() {",
      "  const rows = signal([{ id: '1', name: 'a' }]);",
      "  const filtered = () => rows().filter((r) => r.name.length > 0);",
      "  const paged = () => filtered().slice(0, 10);",
      "  const cached = computed(() => rows().filter((r) => r.name.length > 0));",
      "  const runAction = async () => { rows().map((r) => r.id); };",
      "  const columns: DataTableColumn[] = [",
      "    { key: 'ok1', title: 'ok1', renderCell: (cell) => <Text>{rows()[cell.row]?.name}</Text> },",
      "    { key: 'ok2', title: 'ok2', renderCell: (cell) => <Text>{cached()[cell.row]?.name}</Text> },",
      "    { key: 'ok3', title: 'ok3', renderCell: (cell) => <Button onPress={() => { void runAction(); rows().find((r) => r.id === cell.text); }} /> },",
      "    { key: 'bad1', title: 'bad1', renderCell: (cell) => <Text>{paged()[cell.row]?.name}</Text> },",
      "    { key: 'bad2', title: 'bad2', renderCell: (cell) => <Text>{rows().find((r) => r.id === cell.text)?.name}</Text> },",
      "  ];",
      "  return <DataTable headerHeight={32} rowHeight={36} columns={columns} data={[]} />;",
      "}",
    ].join("\n");
    const violations = scanNshUiSource("app/views/demo/Demo.tsx", src);
    expect(violations.map((v) => [v.rule, v.line])).toEqual([
      ["render-cell-uncached-derivation", 13],
      ["render-cell-uncached-derivation", 14],
    ]);
  });

  it("flags mobile-reachable AppDialog primary and footer buttons below 48px while allowing touchControlHeight, segmented toggles, and desktop-only exemptions", () => {
    const src = [
      'import { View } from "nsh";',
      'import { Button } from "nsh/base";',
      'import { AppDialog, ModalCard } from "../../components";',
      'import { touchControlHeight } from "../../state/responsive";',
      "export function Demo(open: () => boolean, active: boolean, onClose: () => void) {",
      "  return (",
      '    <AppDialog name="d" open={open} onOpenChange={() => onClose()}>',
      "      <ModalCard width={420}>",
      '        <View class="flex-row rounded-[6px] border border-border bg-background p-0.5">',
      '          <Button class={`flex-1 min-h-8 py-1 items-center justify-center ${active ? "bg-primary" : "hover:bg-accent"}`} />',
      "        </View>",
      '        <View class="flex-row justify-end gap-2">',
      '          <Button class={`${touchControlHeight("h-8")} px-3 border bg-secondary items-center justify-center`} />',
      '          <Button class={`${touchControlHeight("h-8")} px-3 bg-primary items-center justify-center`} />',
      '          <Button class="h-8 px-3 border bg-secondary items-center justify-center" />',
      '          <Button class="h-8 px-3 bg-primary items-center justify-center" />',
      "          {active ? (",
      '            <Button class="h-8 px-3 border bg-secondary items-center justify-center" />',
      "          ) : null}",
      "        </View>",
      '        <View class="flex-row justify-end gap-2">',
      '          <Button class="min-h-12 py-1 px-3 bg-destructive items-center justify-center" />',
      "        </View>",
      "      </ModalCard>",
      "    </AppDialog>",
      "  );",
      "}",
    ].join("\n");
    const violations = scanNshUiSource("app/views/demo/DialogDemo.tsx", src);
    expect(violations.map((v) => [v.rule, v.line])).toEqual([
      ["dialog-touch-button-height", 15],
      ["dialog-touch-button-height", 16],
      ["dialog-touch-button-height", 18],
    ]);
    expect(scanNshUiSource("app/shell/WindowCloseModal.tsx", src)).toEqual([]);
    expect(scanNshUiSource("app/views/ai/AiWorkbenchView.tsx", src)).toEqual([]);
    const widthViolations = scanNshUiSource(
      "app/views/ai/AiWorkbenchView.tsx",
      [
        'import { View } from "nsh";',
        'import { AppDialog } from "../../components";',
        'export const D = (o: () => boolean) => <AppDialog name="x" open={o} onOpenChange={() => {}}><View class="w-[420px]" /></AppDialog>;',
      ].join("\n"),
    );
    expect(widthViolations.map((v) => v.rule)).toEqual(["dialog-fixed-width"]);
  });

  it("flags full-width buttons below 48px inside touch/mobile branches while ignoring compact toolbar buttons and desktop branches", () => {
    const src = [
      'import { If, View } from "nsh";',
      'import { Button } from "nsh/base";',
      'import { isMobileTier, isTabletPortraitTier, isTouchUi, showShortcutHints } from "../../state/responsive";',
      "export function Demo() {",
      "  return (",
      "    <View>",
      "      <If when={isMobileTier()}>",
      '        <Button class="h-10 w-full px-3 bg-card items-center justify-center" />',
      '        <Button class="h-8 px-2.5 bg-card items-center justify-center" />',
      '        <Button class="min-h-12 py-1 w-full px-3 bg-card items-center justify-center" />',
      "      </If>",
      "      <If when={isTouchUi()}>",
      '        <Button class="h-11 w-full px-3 bg-card items-center justify-center" />',
      "      </If>",
      "      <If when={!isTabletPortraitTier()}>",
      '        <Button class="h-8 w-full px-3 bg-card items-center justify-center" />',
      "      </If>",
      "      <If when={showShortcutHints()}>",
      '        <Button class="h-8 w-full px-3 bg-card items-center justify-center" />',
      "      </If>",
      "    </View>",
      "  );",
      "}",
    ].join("\n");
    const violations = scanNshUiSource("app/views/demo/TouchBranch.tsx", src);
    expect(violations.map((v) => [v.rule, v.line])).toEqual([
      ["touch-branch-full-width-button-height", 8],
      ["touch-branch-full-width-button-height", 13],
    ]);
  });

  it("flags ad-hoc !platform.desktop checks in views and shells while exempting keymap.bind effects and responsive/shortcuts modules", () => {
    const src = [
      'import { effect, keymap, platform, View } from "nsh";',
      "export function Demo() {",
      "  const isTouch = !platform.desktop;",
      "  effect(() => {",
      "    if (!platform.desktop) return;",
      '    const unbind = keymap.bind("mod+enter", () => {});',
      "    return unbind;",
      "  });",
      '  return <View class={isTouch ? "p-2" : "p-4"} />;',
      "}",
    ].join("\n");
    const violations = scanNshUiSource("app/views/demo/PlatformDemo.tsx", src);
    expect(violations.map((v) => [v.rule, v.line])).toEqual([["ad-hoc-platform-desktop", 3]]);
    expect(scanNshUiSource("app/shell/ShellDemo.tsx", src).map((v) => v.rule)).toEqual([
      "ad-hoc-platform-desktop",
    ]);
    expect(scanNshUiSource("app/state/responsive.ts", src)).toEqual([]);
    expect(scanNshUiSource("app/state/shortcuts.ts", src)).toEqual([]);
  });

  it("flags raw route name checks in bindViewShortcuts when and raw query?.tab comparisons in views", () => {
    const src = [
      'import { bindViewShortcuts } from "../../state/shortcuts";',
      'import { currentRoute, currentRouteName } from "../../state/router";',
      "export function Demo() {",
      '  bindViewShortcuts({ n: () => {} }, { when: () => currentRoute().name === "budget" });',
      '  bindViewShortcuts({ n: () => {} }, { when: () => currentRouteName() === "settings" });',
      '  bindViewShortcuts({ n: () => {} }, { view: "budget" });',
      "  bindViewShortcuts({ n: () => {} }, { when: () => true });",
      '  const badTab = currentRoute().query?.tab === "subscriptions";',
      '  const badTab2 = currentRoute().query.tab !== "loans";',
      "  const okNormalize = Boolean(currentRoute().query?.tab);",
      "  return { badTab, badTab2, okNormalize };",
      "}",
    ].join("\n");
    const violations = scanNshUiSource("app/views/demo/ShortcutDemo.tsx", src);
    expect(violations.map((v) => [v.rule, v.line])).toEqual([
      ["shortcut-raw-route-when", 4],
      ["shortcut-raw-route-when", 5],
      ["raw-query-tab-compare", 8],
      ["raw-query-tab-compare", 9],
    ]);
    expect(scanNshUiSource("app/state/router.ts", src)).toEqual([]);
  });
});
