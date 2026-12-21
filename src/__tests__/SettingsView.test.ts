import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { findButton, findBodyButtonByTestId } from "@ledger/test-support/dom";
import { mount } from "@vue/test-utils";
import { nextTick } from "vue";
import { flushPromises } from "@vue/test-utils";
import { setActivePinia, createPinia } from "pinia";

import { createMemoryHistory, createRouter } from "vue-router";
import { useAppStore } from "@/stores/app";
import { applyLocale } from "@ledger/i18n";
import SettingsView from "@/views/SettingsView.vue";
import CategoryManager from "@/categories/CategoryManager.vue";
import { captureLastListener, mockListen } from "@ledger/test-support/listen-mock";
import { getSavedClosedFeatures } from "@ledger/utils/view-state";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  save: vi.fn(),
}));

import { open, save } from "@tauri-apps/plugin-dialog";

const mockOpen = vi.mocked(open);
const mockSave = vi.mocked(save);

function dataLocationInfo(
  overrides: Partial<{
    active_dir: string;
    configured_dir: string | null;
    pending_restart: boolean;
    fallback_reason: string | null;
  }> = {},
) {
  return {
    active_dir: "/Users/me/Library/Application Support/ledger",
    configured_dir: null,
    pending_restart: false,
    fallback_reason: null,
    ...overrides,
  };
}

const SCENE_DEFAULTS = {
  list_backups: [],
  get_log_level: { level: "info" },
  app_build_info: { version: "0.10.0", platform: "macos", arch: "aarch64" },
  create_backup: {
    path: "/tmp/ledger-backup.db.zip",
    size_bytes: 1024,
    schema_version: 4,
    created_at: "2026-01-01T00:00:00Z",
  },
  restore_backup: { schema_version: 4, restored_at: "2026-01-01T00:00:00Z" },
  restart_app: null,
  prune_backups: { kept: 0, deleted: [], failed: [] },
  get_auto_backup_state: {
    enabled: true,
    last_backup_at: null,
    consecutive_failures: 0,
    failure_alerting: false,
  },
  set_auto_backup_enabled: null,
};

const SCENE_OVERRIDES = {
  get_data_location_info: () => dataLocationInfo(),
};

function findCardByTitle(wrapper: ReturnType<typeof mount>, title: string) {
  return wrapper.findAll(".n-card").find((c) => c.find(".n-card-header__main").text() === title);
}

async function openTab(wrapper: ReturnType<typeof mount>, label: string) {
  const tab = wrapper.findAll(".n-tabs-tab").find((t) => t.text() === label);
  expect(tab, `设置页应存在「${label}」Tab`).toBeTruthy();
  await tab!.trigger("click");
  await nextTick();
}

beforeEach(async () => {
  mockOpen.mockReset();
  mockSave.mockReset();
  const base = wireInvokeSeam({
    defaults: SCENE_DEFAULTS,
    overrides: SCENE_OVERRIDES,
    refreshReferenceStores: true,
  });
  await base.ready;
});

describe("SettingsView.vue Tab 分域（issue #157 ADR-0022 立项；现役格局 7 页签）", () => {
  it("Tab 格局为 通用 → 分类 → 币种 → 数据 → 定时 → 功能 → 关于，共 7 个，功能插在关于之前、关于在末位（#308 定时；#444 商户 Tab 移除；#1243 功能 Tab；#1664 币种页签自「分类」拆出，ADR-0022 修订）", () => {
    const wrapper = mount(SettingsView);
    const labels = wrapper.findAll(".n-tabs-tab").map((t) => t.text());
    expect(labels).toEqual(["通用", "分类", "币种", "数据", "定时", "功能", "关于"]);
  });

  it("英文界面：Tab 页签以英文渲染，切回中文后恢复（issue #352）", async () => {
    await applyLocale("en-US");
    let enLabels: string[] = [];
    try {
      const wrapper = mount(SettingsView);
      enLabels = wrapper.findAll(".n-tabs-tab").map((tab) => tab.text());
    } finally {
      await applyLocale("zh-CN");
      await nextTick();
    }
    expect(enLabels).toEqual([
      "General",
      "Categories",
      "Currencies",
      "Data",
      "Scheduled",
      "Features",
      "About",
    ]);
    const wrapper = mount(SettingsView);
    expect(wrapper.findAll(".n-tabs-tab").map((tab) => tab.text())).toEqual([
      "通用",
      "分类",
      "币种",
      "数据",
      "定时",
      "功能",
      "关于",
    ]);
  });

  it("旧 Tab（备份与恢复 / 外观 / 存储位置）全部消失", () => {
    const wrapper = mount(SettingsView);
    const labels = wrapper.findAll(".n-tabs-tab").map((t) => t.text());
    expect(labels).not.toContain("分类与币种");
    expect(labels).not.toContain("备份与恢复");
    expect(labels).not.toContain("外观");
    expect(labels).not.toContain("存储位置");
    expect(labels).not.toContain("商户");
  });

  it("设置面联动：关闭「定时」后设置页「定时」Tab 消失，重新打开即回来（issue #1243 范围 3）", async () => {
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "功能");
    await wrapper.find('[data-testid="feature-toggle-scheduled"] .n-switch').trigger("click");
    await nextTick();
    const closedLabels = wrapper.findAll(".n-tabs-tab").map((t) => t.text());
    expect(closedLabels).not.toContain("定时");
    expect(closedLabels).toEqual(["通用", "分类", "币种", "数据", "功能", "关于"]);
    await wrapper.find('[data-testid="feature-toggle-scheduled"] .n-switch').trigger("click");
    await nextTick();
    expect(wrapper.findAll(".n-tabs-tab").map((t) => t.text())).toContain("定时");
  });

  it("关闭「定时」跨启动保持：新一次启动的设置页仍无「定时」Tab，localStorage 为唯一落点（零后端调用）", async () => {
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "功能");
    await wrapper.find('[data-testid="feature-toggle-scheduled"] .n-switch').trigger("click");
    await nextTick();
    expect(getSavedClosedFeatures()).toEqual(["scheduled"]);
    wrapper.unmount();

    setActivePinia(createPinia());
    const restarted = mount(SettingsView);
    expect(restarted.findAll(".n-tabs-tab").map((t) => t.text())).not.toContain("定时");
    await openTab(restarted, "功能");
    const scheduledSwitch = restarted.find('[data-testid="feature-toggle-scheduled"] .n-switch');
    expect(scheduledSwitch.attributes("aria-checked")).toBe("false");
    const callsBeforeToggle = mockInvoke.mock.calls.length;
    await scheduledSwitch.trigger("click");
    await nextTick();
    expect(mockInvoke.mock.calls.length).toBe(callsBeforeToggle);
    expect(restarted.findAll(".n-tabs-tab").map((t) => t.text())).toContain("定时");
  });

  it("「通用」默认激活，含深色模式开关与日志卡片，不含展示币种与账本级本位币基准（issue #858 币种设置拆分；issue #930 日志卡片迁入；#1664 展示币种迁「币种」页签）", async () => {
    const wrapper = mount(SettingsView);
    const html = wrapper.html();
    expect(html).toContain("深色模式");
    expect(html).toContain("日志等级");
    expect(html).toContain("打开日志目录");
    expect(html).not.toContain("展示币种");
    expect(html).not.toContain("本位币基准");
    expect(wrapper.find(".n-switch").attributes("aria-checked")).toBe("true");
  });

  it("「通用」内切换深色模式开关更新 app store 主题", async () => {
    const store = useAppStore();
    const wrapper = mount(SettingsView);
    await wrapper.find(".n-switch").trigger("click");
    expect(store.theme).toBe("light");
  });

  it("「币种」含本位币基准、展示币种与汇率同步卡，「分类」回归纯分类管理器（#1664，ADR-0022 修订）", async () => {
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "币种");
    const html = wrapper.html();
    expect(html).toContain("本位币基准");
    expect(html).toContain("展示币种");
    expect(html).toContain("同步汇率");
    expect(html).not.toContain("支持币种");
    expect(html).not.toContain("默认币种");
    await openTab(wrapper, "分类");
    expect(wrapper.findComponent(CategoryManager).exists()).toBe(true);
    expect(wrapper.html()).not.toContain("本位币基准");
    expect(wrapper.html()).not.toContain("同步汇率");
  });

  it("「数据」页签内部子页签为 备份 / 存储位置 / 数据修复，默认「备份」（issue #568）", async () => {
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await flushPromises();
    const labels = wrapper.findAll(".n-tabs-tab").map((t) => t.text());
    expect(labels).toContain("备份");
    expect(labels).toContain("存储位置");
    expect(labels).toContain("数据修复");
    const html = wrapper.html();
    expect(html).toContain("一键备份");
    expect(html).not.toContain("数据存储位置");
  });

  it("子页签来回切换备份列表不卸载重拉（子 pane show:lazy + 显式 key，issue #568）", async () => {
    useAppStore().setBackupDir("/Users/me/backups");
    let listBackupsCalls = 0;
    wireInvokeSeam({
      defaults: SCENE_DEFAULTS,
      overrides: {
        ...SCENE_OVERRIDES,
        list_backups: () => {
          listBackupsCalls++;
          return Promise.resolve([]);
        },
      },
    });
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await flushPromises();
    expect(listBackupsCalls).toBe(1);
    await openTab(wrapper, "存储位置");
    await openTab(wrapper, "数据修复");
    await openTab(wrapper, "备份");
    await flushPromises();
    expect(listBackupsCalls).toBe(1);
    expect(wrapper.html()).toContain("当前共 0 个备份，上限 30 个");
  });

  it("子页签选中态不持久化：离开设置页再回来默认回「备份」（issue #568）", async () => {
    wireInvokeSeam({
      defaults: SCENE_DEFAULTS,
      overrides: {
        ...SCENE_OVERRIDES,
        get_data_location_info: () => Promise.resolve(dataLocationInfo()),
      },
    });
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await flushPromises();
    await openTab(wrapper, "存储位置");
    await flushPromises();
    expect(wrapper.html()).toContain("数据存储位置");
    wrapper.unmount();

    const wrapper2 = mount(SettingsView);
    await openTab(wrapper2, "数据");
    await flushPromises();
    const html = wrapper2.html();
    expect(html).toContain("一键备份");
    expect(html).not.toContain("数据存储位置");
  });

  it("设置页内容列单列动态宽度：卡片随窗口铺满内容区，不再固定 720px（issue #651 修订）", () => {
    const wrapper = mount(SettingsView);
    const column = wrapper.find('[data-testid="settings-column"]');
    expect(column.exists()).toBe(true);
    expect(column.classes()).toContain("settings-column");
    expect(wrapper.find(".settings-card-stack").exists()).toBe(true);
    expect(column.attributes("style") ?? "").not.toContain("max-width");
  });

  it("备份列表在 Tab 切换间保留缓存，不随切换重拉", async () => {
    useAppStore().setBackupDir("/Users/me/backups");
    let listBackupsCalls = 0;
    wireInvokeSeam({
      defaults: SCENE_DEFAULTS,
      overrides: {
        ...SCENE_OVERRIDES,
        list_backups: () => {
          listBackupsCalls++;
          return Promise.resolve([]);
        },
      },
    });
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await flushPromises();
    expect(listBackupsCalls).toBe(1);
    expect(wrapper.html()).toContain("当前共 0 个备份，上限 30 个");

    await openTab(wrapper, "通用");
    await openTab(wrapper, "数据");
    await flushPromises();
    expect(listBackupsCalls).toBe(1);
    expect(wrapper.html()).toContain("当前共 0 个备份，上限 30 个");
  });

  it("备份与恢复：目录选择持久化到 localStorage", async () => {
    mockOpen.mockResolvedValue("/Users/me/ledger-backups");
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await nextTick();
    const dirBtn = findButton(wrapper, "选择目录")!;
    await dirBtn.trigger("click");
    await nextTick();
    expect(mockOpen).toHaveBeenCalledWith({
      directory: true,
      multiple: false,
      title: "选择备份目录",
    });
    expect(localStorage.getItem("backup_dir")).toBe('"/Users/me/ledger-backups"');
  });

  it("一键备份调用 create_backup 命令", async () => {
    const store = useAppStore();
    store.setBackupDir("/Users/me/backups");
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await nextTick();
    const backupBtn = findButton(wrapper, "一键备份")!;
    await backupBtn.trigger("click");
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith(
      "create_backup",
      expect.objectContaining({
        targetPath: expect.stringMatching(/ledger-backup-\d{8}-\d{6}\.db\.zip$/),
      }),
    );
    expect(wrapper.html()).toContain("最近备份");
  });

  it("一键备份写入受管目录后自动滚动清理", async () => {
    const store = useAppStore();
    store.setBackupDir("/Users/me/backups");
    wireInvokeSeam({
      defaults: SCENE_DEFAULTS,
      overrides: {
        ...SCENE_OVERRIDES,
        create_backup: () => ({
          path: "/Users/me/backups/ledger-backup-20260101-010101.db.zip",
          size_bytes: 1024,
          schema_version: 4,
          created_at: "2026-01-01T01:01:01Z",
        }),
      },
    });
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await nextTick();
    const backupBtn = findButton(wrapper, "一键备份")!;
    await backupBtn.trigger("click");
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("prune_backups", {
      dir: "/Users/me/backups",
      keep: 30,
    });
  });

  it("备份文件列表展示数量与上限，手动清理需确认", async () => {
    const store = useAppStore();
    store.setBackupDir("/Users/me/backups");
    store.setBackupMaxCount(1);
    wireInvokeSeam({
      defaults: SCENE_DEFAULTS,
      overrides: {
        ...SCENE_OVERRIDES,
        list_backups: () => [
          {
            file_name: "ledger-backup-20260102-010101.db.zip",
            path: "/Users/me/backups/ledger-backup-20260102-010101.db.zip",
            size_bytes: 2048,
            created_at: "2026-01-02T01:01:01Z",
            kind: "manual",
            encrypted: false,
            source_device_id: "dev-this",
            source_unknown: false,
          },
          {
            file_name: "ledger-backup-20260101-010101.db.zip",
            path: "/Users/me/backups/ledger-backup-20260101-010101.db.zip",
            size_bytes: 1024,
            created_at: "2026-01-01T01:01:01Z",
            kind: "manual",
            encrypted: false,
            source_device_id: "dev-this",
            source_unknown: false,
          },
        ],
        prune_backups: () => ({
          kept: 1,
          deleted: ["ledger-backup-20260101-010101.db.zip"],
          failed: [],
        }),
        get_device_id: "dev-this",
      },
    });
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await flushPromises();
    expect(wrapper.html()).toContain("当前共 2 个备份，上限 1 个");
    const pruneBtn = findButton(wrapper, "立即清理")!;
    await pruneBtn.trigger("click");
    await flushPromises();
    const confirmPruneBtn = findBodyButtonByTestId("danger-confirm");
    expect(confirmPruneBtn, "清理确认弹窗应弹出").toBeTruthy();
    await confirmPruneBtn!.trigger("click");
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("prune_backups", { dir: "/Users/me/backups", keep: 1 });
  });

  it("备份保留上限可配置并持久化", async () => {
    const store = useAppStore();
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await nextTick();
    const input = wrapper.find(".n-input-number input");
    await input.setValue("10");
    await input.trigger("blur");
    expect(store.backupMaxCount).toBe(10);
    expect(localStorage.getItem("backup_max_count")).toBe("10");
  });

  it("自动备份卡片展示开关与上次自动备份时间", async () => {
    wireInvokeSeam({
      defaults: SCENE_DEFAULTS,
      overrides: {
        ...SCENE_OVERRIDES,
        get_auto_backup_state: () => ({
          enabled: false,
          last_backup_at: "2026-02-17T09:30:00Z",
          consecutive_failures: 0,
          failure_alerting: false,
        }),
      },
    });
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await flushPromises();
    const html = wrapper.html();
    expect(html).toContain("自动备份");
    expect(html).toContain("上次自动备份：2026-02-17 09:30");
    const backupSwitch = findCardByTitle(wrapper, "自动备份")!.find(".n-switch");
    expect(backupSwitch.attributes("aria-checked")).toBe("false");
  });

  it("切换自动备份开关调用 set_auto_backup_enabled 并刷新展示", async () => {
    useAppStore().setBackupDir("/Users/me/backups");
    let enabledState = true;
    wireInvokeSeam({
      defaults: SCENE_DEFAULTS,
      overrides: {
        ...SCENE_OVERRIDES,
        get_auto_backup_state: () => ({
          enabled: enabledState,
          last_backup_at: null,
          consecutive_failures: 0,
          failure_alerting: false,
        }),
        set_auto_backup_enabled: (args?: Record<string, unknown>) => {
          enabledState = args?.enabled === true;
          return Promise.resolve();
        },
      },
    });
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await flushPromises();
    const backupSwitch = findCardByTitle(wrapper, "自动备份")!.find(".n-switch");
    await backupSwitch.trigger("click");
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("set_auto_backup_enabled", { enabled: false });
    expect(backupSwitch.attributes("aria-checked")).toBe("false");
  });

  it("未配置备份目录时提示引导，配置后提示消失", async () => {
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await flushPromises();
    expect(wrapper.html()).toContain("设置备份目录后自动备份生效");

    useAppStore().setBackupDir("/Users/me/backups");
    await nextTick();
    expect(wrapper.html()).not.toContain("设置备份目录后自动备份生效");
  });

  it("恢复前经应用内弹窗确认（issue #572）：读取备份元数据，确认后带 passphrase 调用 restore_backup", async () => {
    mockOpen.mockResolvedValueOnce("/Users/me/backups/ledger-backup.db.zip");
    wireInvokeSeam({
      defaults: SCENE_DEFAULTS,
      overrides: {
        ...SCENE_OVERRIDES,
        get_backup_meta: () => ({ kind: "manual", encrypted: false }),
        get_encryption_status: () => ({ locked: false, file_encrypted: false }),
      },
    });
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await nextTick();
    const restoreBtn = findButton(wrapper, "从备份恢复")!;
    await restoreBtn.trigger("click");
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("get_backup_meta", {
      path: "/Users/me/backups/ledger-backup.db.zip",
    });
    expect(mockInvoke).not.toHaveBeenCalledWith("restore_backup", expect.anything());
    const confirmBtn = findBodyButtonByTestId("restore-confirm");
    expect(confirmBtn, "恢复确认弹窗应弹出").toBeTruthy();
    await confirmBtn!.trigger("click");
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("restore_backup", {
      backupPath: "/Users/me/backups/ledger-backup.db.zip",
      passphrase: null,
    });
  });

  it("备份文件列表展示来源列，区分自动与手动（issue #129）", async () => {
    const store = useAppStore();
    store.setBackupDir("/Users/me/backups");
    wireInvokeSeam({
      defaults: SCENE_DEFAULTS,
      overrides: {
        ...SCENE_OVERRIDES,
        list_backups: () => [
          {
            file_name: "ledger-auto-20260217-093000.db.zip",
            path: "/Users/me/backups/ledger-auto-20260217-093000.db.zip",
            size_bytes: 4096,
            created_at: "2026-02-17T09:30:00Z",
            kind: "auto",
          },
          {
            file_name: "ledger-backup-20260101-010101.db.zip",
            path: "/Users/me/backups/ledger-backup-20260101-010101.db.zip",
            size_bytes: 1024,
            created_at: "2026-01-01T01:01:01Z",
            kind: "manual",
          },
        ],
      },
    });
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await flushPromises();

    const headers = wrapper.findAll("th").map((t) => t.text());
    expect(headers).toContain("来源");
    const cellTexts = wrapper.findAll("tbody td").map((t) => t.text());
    expect(cellTexts).toContain("自动");
    expect(cellTexts).toContain("手动");
  });

  it("ledger:backups-changed 到达后自动刷新备份列表（issue #129）", async () => {
    useAppStore().setBackupDir("/Users/me/backups");
    mockListen.mockReset();
    const readBackupsChanged = captureLastListener();
    let backupList: unknown[] = [];
    wireInvokeSeam({
      defaults: SCENE_DEFAULTS,
      overrides: {
        ...SCENE_OVERRIDES,
        list_backups: () => Promise.resolve(backupList),
        get_auto_backup_state: () => ({
          enabled: true,
          last_backup_at: null,
          consecutive_failures: 0,
          failure_alerting: false,
        }),
      },
    });

    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await flushPromises();
    expect(wrapper.html()).toContain("当前共 0 个备份，上限 30 个");

    backupList = [
      {
        file_name: "ledger-auto-20260217-093000.db.zip",
        path: "/Users/me/backups/ledger-auto-20260217-093000.db.zip",
        size_bytes: 4096,
        created_at: "2026-02-17T09:30:00Z",
        kind: "auto",
      },
    ];
    readBackupsChanged()?.();
    await flushPromises();

    expect(wrapper.html()).toContain("当前共 1 个备份，上限 30 个");
    const cellTexts = wrapper.findAll("tbody td").map((t) => t.text());
    expect(cellTexts).toContain("ledger-auto-20260217-093000.db.zip");
    expect(cellTexts).toContain("自动");
  });

  it("存储位置异常态文案不变：待重启提示与回退告警照常展示", async () => {
    wireInvokeSeam({
      defaults: SCENE_DEFAULTS,
      overrides: {
        ...SCENE_OVERRIDES,
        get_data_location_info: () =>
          Promise.resolve(
            dataLocationInfo({ pending_restart: true, configured_dir: "/Users/me/ledger-data" }),
          ),
      },
    });
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "数据");
    await openTab(wrapper, "存储位置");
    await flushPromises();
    let html = wrapper.html();
    expect(html).toContain("数据存储位置");
    expect(html).toContain("/Users/me/ledger-data");
    expect(html).toContain("下次启动");

    wireInvokeSeam({
      defaults: SCENE_DEFAULTS,
      overrides: {
        ...SCENE_OVERRIDES,
        get_data_location_info: () =>
          Promise.resolve(dataLocationInfo({ fallback_reason: "配置的位置不可用：权限不足" })),
      },
    });
    const wrapper2 = mount(SettingsView);
    await openTab(wrapper2, "数据");
    await openTab(wrapper2, "存储位置");
    await flushPromises();
    html = wrapper2.html();
    expect(html).toContain("已回退到默认位置");
    expect(html).toContain("权限不足");
  });
});

describe("SettingsView.vue 页签内容存在性矩阵（issue #769：切页签断言文案在场的用例收行）", () => {
  it.each([
    { nav: "进入「通用」页签", path: ["通用"], texts: ["界面语言", "跟随系统"] },
    { nav: "进入「关于」页签", path: ["关于"], texts: ["版本号"] },
    { nav: "进入「数据」页签", path: ["数据"], texts: ["上次自动备份：从未"] },
    { nav: "进入「数据 → 备份」子页签", path: ["数据", "备份"], texts: ["一键备份", "从备份恢复"] },
    {
      nav: "进入「数据 → 存储位置」子页签",
      path: ["数据", "存储位置"],
      texts: ["数据存储位置", "/Users/me/Library/Application Support/ledger"],
    },
    { nav: "进入「数据 → 数据修复」子页签", path: ["数据", "数据修复"], texts: ["账户余额缓存"] },
  ])("$nav：期望文案在场 $texts", async ({ path, texts }) => {
    const wrapper = mount(SettingsView);
    for (const tab of path) {
      await openTab(wrapper, tab);
      await flushPromises();
    }
    const html = wrapper.html();
    for (const text of texts) expect(html).toContain(text);
  });
});

describe("SettingsView 路由参数定位页签（#2551）", () => {
  it("?tab=currencies 直达币种页签", async () => {
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [{ path: "/settings", name: "settings", component: SettingsView }],
    });
    await router.push("/settings?tab=currencies");
    await router.isReady();
    const wrapper = mount(SettingsView, { global: { plugins: [router] } });
    await flushPromises();
    const activeTab = wrapper.find(".n-tabs-tab--active");
    expect(activeTab.text()).toBe("币种");
    expect(wrapper.html()).toContain("本位币基准");
    expect(wrapper.html()).toContain("同步汇率");

    await wrapper
      .findAll(".n-tabs-tab")
      .find((t) => t.text() === "通用")!
      .trigger("click");
    await flushPromises();
    expect(wrapper.find(".n-tabs-tab--active").text()).toBe("通用");
    expect(router.currentRoute.value.query.tab, "切页签不回写 ?tab=").toBe("currencies");
  });
});

describe("SettingsView.vue 定时 Tab：设备级自动执行开关（issue #308 / ADR-0042）", () => {
  it("「定时」内含自动执行卡片：默认关，附「只应在一台机器开启」与设备偏好说明", async () => {
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "定时");
    const card = findCardByTitle(wrapper, "自动执行");
    expect(card, "「定时」Tab 应存在「自动执行」卡片").toBeTruthy();
    const text = card!.text();
    expect(text).toContain("自动执行只应在一台机器开启");
    expect(text).toContain("不随备份");
    expect(card!.find(".n-switch").attributes("aria-checked")).toBe("false");
  });

  it("切换开关更新 store 并持久化 localStorage（设备偏好落点，不经后端持久化）", async () => {
    const store = useAppStore();
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "定时");
    const sw = findCardByTitle(wrapper, "自动执行")!.find(".n-switch");
    await sw.trigger("click");
    expect(store.autoExecutionEnabled).toBe(true);
    expect(localStorage.getItem("auto_execution_enabled")).toBe("true");
    expect(findCardByTitle(wrapper, "自动执行")!.find(".n-switch").attributes("aria-checked")).toBe(
      "true",
    );
    await sw.trigger("click");
    expect(store.autoExecutionEnabled).toBe(false);
    expect(localStorage.getItem("auto_execution_enabled")).toBe("false");
  });
});

describe("自动执行开关整行可点与 aria（#2571 中4/低12）", () => {
  it("开关带 aria-label，点标签文字整行也可切换（≥48px 行）", async () => {
    const store = useAppStore();
    const wrapper = mount(SettingsView);
    await openTab(wrapper, "定时");
    const card = findCardByTitle(wrapper, "自动执行")!;
    const sw = card.find(".n-switch");
    expect(sw.attributes("aria-label")).toContain("开启后自动落账");
    const row = card.find('[data-testid="scheduled-switch-row"]');
    expect(row.exists()).toBe(true);
    expect(row.element.tagName).toBe("LABEL");
    await row.trigger("click");
    expect(store.autoExecutionEnabled).toBe(true);
    await row.trigger("click");
    expect(store.autoExecutionEnabled).toBe(false);
  });
});
