import { describe, it, expect } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { setFakeMedia } from "@ledger/test-support/media-mock";
import ShortcutSettings from "@/settings/ShortcutSettings.vue";
import { deriveViewShortcuts, shortcutHint } from "@/composables/useViewShortcuts";
import { CREATE_KIND_KEYS } from "@/composables/useCreateShortcuts";
import { PAGINATION_KEYS } from "@/composables/usePaginationShortcuts";
import { PERIOD_STEP_KEYS } from "@/composables/useTimePeriodShortcuts";
import { useSidebarOrderStore } from "@/stores/sidebar-order";
import { useFeatureToggleStore } from "@/settings/feature-toggles";
import { viewLabel } from "@ledger/i18n/view-label";

function setPointer() {
  setFakeMedia({ width: 1280, hover: "hover", pointer: "fine" });
}

describe("ShortcutSettings.vue — 快捷键一览卡（issue #2347，仅呈现既有键位）", () => {
  it("视图区逐项与 deriveViewShortcuts + shortcutHint 派生一致", async () => {
    setPointer();
    const wrapper = mount(ShortcutSettings);
    await flushPromises();

    const expected = deriveViewShortcuts(
      useSidebarOrderStore().sidebarGroupOrders,
      useFeatureToggleStore().closedFeatures,
    ).map((shortcut) => ({
      label: viewLabel(shortcut.name),
      hint: shortcut.key !== null ? shortcutHint(shortcut.key) : "无",
    }));
    const rows = wrapper.findAll('[data-testid="shortcut-view-row"]');
    expect(rows.map((row) => row.text())).toEqual(expected.map((row) => `${row.label}${row.hint}`));
    expect(wrapper.text()).toContain("切换视图");
    expect(wrapper.text()).toContain("交易");
    expect(wrapper.text()).toContain(shortcutHint("1"));
  });

  it("视图区键位随侧栏排序跟随：预算移组首后得组带首键，交易顺位", async () => {
    setPointer();
    const wrapper = mount(ShortcutSettings);
    await flushPromises();
    useSidebarOrderStore().applySidebarSort("budget", "top");
    await flushPromises();

    const rows = wrapper.findAll('[data-testid="shortcut-view-row"]');
    const byLabel = new Map(rows.map((row) => [row.text(), row.text()]));
    expect([...byLabel.keys()].some((text) => text.startsWith("预算"))).toBe(true);
    const budgetRow = rows.find((row) => row.text().startsWith("预算"))!;
    const transactionsRow = rows.find((row) => row.text().startsWith("交易"))!;
    expect(budgetRow.text()).toContain(shortcutHint("1"));
    expect(transactionsRow.text()).toContain(shortcutHint("2"));
  });

  it("记一笔区消费 CREATE_KIND_KEYS：支出/转账/收入的裸键逐项一致", async () => {
    setPointer();
    const wrapper = mount(ShortcutSettings);
    await flushPromises();

    const rows = wrapper.findAll('[data-testid="shortcut-create-row"]');
    expect(rows.map((row) => row.text())).toEqual([
      `支出${CREATE_KIND_KEYS.expense}`,
      `转账${CREATE_KIND_KEYS.transfer}`,
      `收入${CREATE_KIND_KEYS.income}`,
    ]);
    expect(wrapper.text()).toContain("记一笔（交易页）");
  });

  it("翻页与周期区消费 PAGINATION_KEYS / PERIOD_STEP_KEYS", async () => {
    setPointer();
    const wrapper = mount(ShortcutSettings);
    await flushPromises();

    expect(
      wrapper.findAll('[data-testid="shortcut-pagination-row"]').map((row) => row.text()),
    ).toEqual([`上一个${PAGINATION_KEYS.prev}`, `下一个${PAGINATION_KEYS.next}`]);
    expect(wrapper.findAll('[data-testid="shortcut-pagination-row"]')[0]!.text()).toContain("[");
    expect(wrapper.findAll('[data-testid="shortcut-pagination-row"]')[1]!.text()).toContain("]");
    expect(wrapper.findAll('[data-testid="shortcut-period-row"]').map((row) => row.text())).toEqual(
      [`上一个${PERIOD_STEP_KEYS.prev}`, `下一个${PERIOD_STEP_KEYS.next}`],
    );
    expect(wrapper.text()).toContain("翻页（交易页）");
    expect(wrapper.text()).toContain("周期步进（交易页）");
  });

  it("触控档不渲染一览卡", async () => {
    setFakeMedia({ width: 390, hover: "none", pointer: "coarse" });
    const wrapper = mount(ShortcutSettings);
    await flushPromises();
    expect(wrapper.text()).not.toContain("快捷键");
    expect(wrapper.findAll('[data-testid="shortcut-view-row"]')).toHaveLength(0);
    expect(wrapper.findAll('[data-testid="shortcut-create-row"]')).toHaveLength(0);
    expect(wrapper.findAll('[data-testid="shortcut-pagination-row"]')).toHaveLength(0);
    expect(wrapper.findAll('[data-testid="shortcut-period-row"]')).toHaveLength(0);
  });
});
