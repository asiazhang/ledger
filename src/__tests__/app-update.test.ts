import { describe, it, expect, beforeEach, vi } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { captureListenHandlers, type CapturedListener } from "@ledger/test-support/listen-mock";
import { useAppStore } from "@/stores/app";
import { closeTopOverlay } from "@ledger/ui-kit/overlayRegistry";
import UpdateReminderHost from "@/components/UpdateReminderHost.vue";
import {
  UPDATE_AVAILABLE_EVENT,
  UPDATE_DOWNLOAD_PROGRESS_EVENT,
  RELEASE_PAGE_URL,
  compareAppVersions,
  resetAppUpdateForTest,
  useAppUpdate,
} from "@/composables/useAppUpdate";

const openUrl = vi.fn().mockResolvedValue(undefined);
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn((url: string) => openUrl(url)) }));

let handlers: CapturedListener[] = [];

function fireEvent(name: string, payload: unknown): void {
  expect(handlers.length, "事件监听器应已在位").toBeGreaterThan(0);
  for (const handler of handlers) handler({ event: name, payload });
}

function bodyButton(testid: string): HTMLButtonElement {
  const el = document.body.querySelector(`[data-testid="${testid}"]`);
  expect(el, `body 内应存在 ${testid}`).toBeTruthy();
  return el as HTMLButtonElement;
}

async function mountUpdaterSurface() {
  wireInvokeSeam({ defaults: { get_update_surface: "updater" } });
  const wrapper = mount(UpdateReminderHost);
  await flushPromises();
  return wrapper;
}

beforeEach(() => {
  resetAppUpdateForTest();
  handlers = captureListenHandlers();
  openUrl.mockClear();
});

describe("应用更新编排 — 启动提醒与「已提醒版本」记忆（issue #1431）", () => {
  it("启动事件 → 提醒弹层呈现版本号与发布说明，点「稍后」后才记录已提醒版本（#2316）", async () => {
    await mountUpdaterSurface();

    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: "修复了若干问题\n⚠️ 需要迁移" });
    await flushPromises();

    expect(document.body.textContent).toContain("发现新版本");
    expect(
      document.body.querySelector('[data-testid="update-offer-version"]')?.textContent,
    ).toContain("1.2.4");
    expect(document.body.textContent).toContain("修复了若干问题");
    expect(useAppStore().updateRemindedVersion).toBeNull();

    const later = [...document.body.querySelectorAll("button")].find((b) =>
      b.textContent?.includes("以后再说"),
    );
    later!.click();
    await flushPromises();
    expect(useAppStore().updateRemindedVersion).toBe("1.2.4");
  });

  it("点「稍后」标记已提醒后，同一版本再次启动事件不再弹层（每版本至多自动提醒一次，#2316）", async () => {
    await mountUpdaterSurface();
    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: null });
    await flushPromises();
    expect(document.body.textContent).toContain("发现新版本");
    useAppUpdate().dismissFlow();
    await flushPromises();
    expect(useAppStore().updateRemindedVersion).toBe("1.2.4");

    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: null });
    await flushPromises();
    expect(useAppUpdate().modalOpen.value).toBe(false);
  });

  it("新版本号到达时弹层随新版本刷新（latest-wins）", async () => {
    await mountUpdaterSurface();
    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: null });
    await flushPromises();
    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.3.0", notes: null });
    await flushPromises();
    expect(
      document.body.querySelector('[data-testid="update-offer-version"]')?.textContent,
    ).toContain("1.3.0");
  });

  it("release-page 形态（deb 与 Android）忽略启动提醒事件", async () => {
    wireInvokeSeam({ defaults: { get_update_surface: "release-page" } });
    mount(UpdateReminderHost);
    await flushPromises();

    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: null });
    await flushPromises();

    expect(document.body.textContent).not.toContain("发现新版本");
    expect(useAppStore().updateRemindedVersion).toBeNull();
  });

  it("关闭提醒弹层不触发下载（全询问式：取消即取消）", async () => {
    await mountUpdaterSurface();
    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: null });
    await flushPromises();

    bodyButton("update-download-btn");
    const buttons = [...document.body.querySelectorAll("button")];
    const later = buttons.find((b) => b.textContent?.includes("以后再说"));
    expect(later).toBeTruthy();
    later!.click();
    await flushPromises();

    expect(useAppUpdate().modalOpen.value).toBe(false);
    expect(useAppUpdate().stage.value).toBe("idle");
    expect(mockInvoke.mock.calls.some(([c]) => c === "download_update")).toBe(false);
  });
});

describe("应用更新编排 — 下载与安装（全询问式，issue #1430 接缝）", () => {
  it("确认下载：调用 download_update，进度事件驱动弹层进度，完成后进入待安装", async () => {
    let resolveDownload!: (v: unknown) => void;
    await mountUpdaterSurface();
    wireInvokeSeam({
      defaults: { get_update_surface: "updater" },
      overrides: {
        download_update: () =>
          new Promise((resolve) => {
            resolveDownload = resolve;
          }),
      },
    });

    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: null });
    await flushPromises();
    bodyButton("update-download-btn").click();
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([c]) => c === "download_update")).toBe(true);
    fireEvent(UPDATE_DOWNLOAD_PROGRESS_EVENT, { received: 500, total: 1000 });
    await flushPromises();
    expect(document.body.textContent).toContain("正在下载更新");
    expect(document.body.textContent).toContain("50");

    resolveDownload({ version: "1.2.4" });
    await flushPromises();
    expect(document.body.textContent).toContain("更新已就绪");
    expect(
      document.body.querySelector('[data-testid="update-downloaded-version"]')?.textContent,
    ).toContain("1.2.4");
    expect(document.body.textContent).toContain("安装将退出当前应用");
    expect(document.body.querySelector('[data-testid="update-install-btn"]')).toBeTruthy();
  });

  it("总大小未知时进度转不确定态，不呈现百分比", async () => {
    await mountUpdaterSurface();
    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: null });
    await flushPromises();
    wireInvokeSeam({
      overrides: {
        download_update: () => new Promise(() => {}),
      },
    });
    bodyButton("update-download-btn").click();
    await flushPromises();
    fireEvent(UPDATE_DOWNLOAD_PROGRESS_EVENT, { received: 100, total: null });
    await flushPromises();
    expect(document.body.textContent).toContain("正在下载更新");
    expect(document.body.textContent).not.toContain("%");
  });

  it("下载失败回提醒阶段就地报错，可重试", async () => {
    await mountUpdaterSurface();
    let attempts = 0;
    wireInvokeSeam({
      overrides: {
        download_update: () => {
          attempts += 1;
          return attempts === 1
            ? Promise.reject(new Error("更新下载失败，请检查网络后重试"))
            : Promise.resolve({ version: "1.2.4" });
        },
      },
    });
    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: null });
    await flushPromises();

    bodyButton("update-download-btn").click();
    await flushPromises();
    expect(document.body.querySelector('[data-testid="update-flow-error"]')?.textContent).toContain(
      "更新下载失败",
    );
    expect(document.body.querySelector('[data-testid="update-download-btn"]')).toBeTruthy();

    bodyButton("update-download-btn").click();
    await flushPromises();
    expect(attempts).toBe(2);
    expect(document.body.textContent).toContain("更新已就绪");
  });

  it("确认安装：调用 install_update（成功路径不返回，进程随安装重启）", async () => {
    await mountUpdaterSurface();
    wireInvokeSeam({
      overrides: {
        download_update: { version: "1.2.4" },
        install_update: Promise.resolve(undefined),
      },
    });
    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: null });
    await flushPromises();
    bodyButton("update-download-btn").click();
    await flushPromises();

    bodyButton("update-install-btn").click();
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([c]) => c === "install_update")).toBe(true);
  });

  it("安装失败就地报错，弹层保持待安装现场", async () => {
    await mountUpdaterSurface();
    wireInvokeSeam({
      overrides: {
        download_update: { version: "1.2.4" },
        install_update: () => Promise.reject(new Error("更新安装失败，请重试")),
      },
    });
    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: null });
    await flushPromises();
    bodyButton("update-download-btn").click();
    await flushPromises();

    bodyButton("update-install-btn").click();
    await flushPromises();

    expect(document.body.querySelector('[data-testid="update-flow-error"]')?.textContent).toContain(
      "更新安装失败",
    );
    expect(document.body.querySelector('[data-testid="update-install-btn"]')).toBeTruthy();
  });

  it("安装在途 submitting：安装按钮禁用消化备份耗时；兜底文案对准安装前时机", async () => {
    await mountUpdaterSurface();
    let resolveInstall!: (v: unknown) => void;
    wireInvokeSeam({
      overrides: {
        download_update: { version: "1.2.4" },
        install_update: () =>
          new Promise((resolve) => {
            resolveInstall = resolve;
          }),
      },
    });
    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: null });
    await flushPromises();
    bodyButton("update-download-btn").click();
    await flushPromises();

    expect(document.body.textContent).toContain("已自动创建更新前备份");
    expect(document.body.textContent).not.toContain("下载前已自动创建");

    bodyButton("update-install-btn").click();
    await flushPromises();

    expect(bodyButton("update-install-btn").disabled).toBe(true);

    resolveInstall(undefined);
    await flushPromises();
    expect(bodyButton("update-install-btn").disabled).toBe(false);
  });

  it("下载中收起弹层：下载在后端继续，进度事件照常接受；卡片状态行可重开弹层", async () => {
    await mountUpdaterSurface();
    wireInvokeSeam({
      overrides: { download_update: () => new Promise(() => {}) },
    });
    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: null });
    await flushPromises();
    bodyButton("update-download-btn").click();
    await flushPromises();

    bodyButton("update-hide-btn").click();
    await flushPromises();
    expect(useAppUpdate().modalOpen.value).toBe(false);
    expect(useAppUpdate().stage.value).toBe("downloading");

    fireEvent(UPDATE_DOWNLOAD_PROGRESS_EVENT, { received: 750, total: 1000 });
    await flushPromises();

    useAppUpdate().reopenFlow();
    await flushPromises();
    expect(document.body.textContent).toContain("正在下载更新");
    expect(document.body.textContent).toContain("75");
  });

  it("非下载阶段的进度事件被忽略（迟到事件不复活进度）", async () => {
    await mountUpdaterSurface();
    fireEvent(UPDATE_DOWNLOAD_PROGRESS_EVENT, { received: 999, total: 1000 });
    await flushPromises();
    expect(useAppUpdate().stage.value).toBe("idle");
    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: null });
    await flushPromises();
    fireEvent(UPDATE_DOWNLOAD_PROGRESS_EVENT, { received: 999, total: 1000 });
    await flushPromises();
    expect(document.body.textContent).toContain("发现新版本");
    expect(document.body.textContent).not.toContain("正在下载更新");
  });
});

describe("应用更新编排 — 形态探测与发布页引导", () => {
  it("init 探测更新入口形态一次", async () => {
    await mountUpdaterSurface();
    expect(useAppUpdate().surface.value).toBe("updater");
    expect(mockInvoke.mock.calls.filter(([c]) => c === "get_update_surface").length).toBe(1);
  });

  it("形态探测失败按 release-page 兜底（更新入口降级，不影响其余功能）", async () => {
    wireInvokeSeam({
      overrides: { get_update_surface: () => Promise.reject(new Error("命令缺失")) },
    });
    mount(UpdateReminderHost);
    await flushPromises();
    expect(useAppUpdate().surface.value).toBe("release-page");
  });

  it("版本比对：数值段逐段比较，预发布低于正式版", () => {
    expect(compareAppVersions("1.10.0", "1.9.9")).toBeGreaterThan(0);
    expect(compareAppVersions("1.2.4", "1.2.4")).toBe(0);
    expect(compareAppVersions("v1.2.3", "1.2.4")).toBeLessThan(0);
    expect(compareAppVersions("1.2.4-beta.1", "1.2.4")).toBeLessThan(0);
    expect(compareAppVersions("1.2.4-beta.2", "1.2.4-beta.1")).toBeGreaterThan(0);
  });

  it("打开发布页：经 opener 打开 GitHub Releases 最新页", async () => {
    await mountUpdaterSurface();
    await useAppUpdate().openReleasePage();
    expect(openUrl).toHaveBeenCalledWith(RELEASE_PAGE_URL);
  });
});

describe("应用更新编排 — 装后说明持久化与冷启已更新提示（issue #2331）", () => {
  it("确认下载后目标版本与 notes 已持久化（删除落盘接线即红）", async () => {
    await mountUpdaterSurface();
    wireInvokeSeam({
      overrides: {
        download_update: { version: "1.2.4" },
      },
    });
    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: "- 修复甲\n- 新增乙" });
    await flushPromises();
    bodyButton("update-download-btn").click();
    await flushPromises();

    expect(useAppStore().updatePostInstall).toEqual({
      version: "1.2.4",
      notes: "- 修复甲\n- 新增乙",
    });
    expect(JSON.parse(localStorage.getItem("update_post_install") ?? "null")).toEqual({
      version: "1.2.4",
      notes: "- 修复甲\n- 新增乙",
    });
  });

  it("确认安装时再次持久化目标版本与 notes（删除安装落盘即红）", async () => {
    await mountUpdaterSurface();
    wireInvokeSeam({
      overrides: {
        download_update: { version: "1.2.4" },
        install_update: Promise.resolve(undefined),
      },
    });
    fireEvent(UPDATE_AVAILABLE_EVENT, { version: "1.2.4", notes: "安装说明" });
    await flushPromises();
    bodyButton("update-download-btn").click();
    await flushPromises();
    useAppStore().saveUpdatePostInstall(null);

    bodyButton("update-install-btn").click();
    await flushPromises();

    expect(mockInvoke.mock.calls.some(([c]) => c === "install_update")).toBe(true);
    expect(useAppStore().updatePostInstall).toEqual({ version: "1.2.4", notes: "安装说明" });
  });

  it("模拟升级后冷启出现已更新说明，确认后标记已见且不再出现", async () => {
    useAppStore().saveUpdatePostInstall({
      version: "1.2.4",
      notes: "- 修复甲\n- 新增乙\n⚠️ 需要迁移",
    });
    resetAppUpdateForTest();
    wireInvokeSeam({
      defaults: {
        get_update_surface: "updater",
        app_build_info: { version: "1.2.4", platform: "macos", arch: "aarch64" },
      },
    });
    mount(UpdateReminderHost);
    await flushPromises();

    expect(document.body.textContent).toContain("已更新到 1.2.4");
    const points = [...document.querySelectorAll('[data-testid="updated-notes"] li')].map(
      (item) => item.textContent,
    );
    expect(points).toEqual(["修复甲", "新增乙", "⚠️ 需要迁移"]);
    expect(useAppUpdate().updatedOpen.value).toBe(true);

    bodyButton("updated-confirm-btn").click();
    await flushPromises();

    expect(useAppUpdate().updatedOpen.value).toBe(false);
    expect(useAppStore().updateSeenVersion).toBe("1.2.4");
    expect(useAppStore().updatePostInstall).toBeNull();
    expect(localStorage.getItem("update_seen_version")).toBe('"1.2.4"');

    resetAppUpdateForTest();
    mount(UpdateReminderHost);
    await flushPromises();
    expect(useAppUpdate().updatedOpen.value).toBe(false);
    expect(document.body.querySelector('[data-testid="updated-confirm-btn"]')).toBeNull();
  });

  it("已更新弹层接入 Overlay Suppression：closeTopOverlay 关闭并标记已见", async () => {
    useAppStore().saveUpdatePostInstall({ version: "1.2.4", notes: "说明" });
    resetAppUpdateForTest();
    wireInvokeSeam({
      defaults: {
        get_update_surface: "updater",
        app_build_info: { version: "1.2.4", platform: "macos", arch: "aarch64" },
      },
    });
    mount(UpdateReminderHost);
    await flushPromises();
    expect(useAppUpdate().updatedOpen.value).toBe(true);

    expect(closeTopOverlay()).toBe(true);
    await flushPromises();
    expect(useAppUpdate().updatedOpen.value).toBe(false);
    expect(useAppStore().updateSeenVersion).toBe("1.2.4");
  });

  it("无 notes 时冷启只给版本号并可打开发布页", async () => {
    useAppStore().saveUpdatePostInstall({ version: "1.2.4", notes: null });
    resetAppUpdateForTest();
    wireInvokeSeam({
      defaults: {
        get_update_surface: "updater",
        app_build_info: { version: "1.2.4", platform: "macos", arch: "aarch64" },
      },
    });
    mount(UpdateReminderHost);
    await flushPromises();

    expect(document.body.textContent).toContain("已更新到 1.2.4");
    expect(document.querySelector('[data-testid="updated-notes"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="updated-version-only"]')).toBeTruthy();
    bodyButton("updated-open-release-page").click();
    await flushPromises();
    expect(openUrl).toHaveBeenCalledWith(RELEASE_PAGE_URL);
  });

  it("目标版本高于当前构建（尚未安装）时冷启不弹已更新", async () => {
    useAppStore().saveUpdatePostInstall({ version: "9.9.9", notes: "未来说明" });
    resetAppUpdateForTest();
    wireInvokeSeam({
      defaults: {
        get_update_surface: "updater",
        app_build_info: { version: "1.2.3", platform: "macos", arch: "aarch64" },
      },
    });
    mount(UpdateReminderHost);
    await flushPromises();

    expect(useAppUpdate().updatedOpen.value).toBe(false);
    expect(document.body.textContent).not.toContain("已更新到");
    expect(useAppStore().updatePostInstall?.version).toBe("9.9.9");
  });

  it("已见版本不低于目标版本时冷启不再弹并清掉待展示记录", async () => {
    const store = useAppStore();
    store.markUpdateSeen("1.2.4");
    store.saveUpdatePostInstall({ version: "1.2.4", notes: "旧说明" });
    resetAppUpdateForTest();
    wireInvokeSeam({
      defaults: {
        get_update_surface: "updater",
        app_build_info: { version: "1.2.4", platform: "macos", arch: "aarch64" },
      },
    });
    mount(UpdateReminderHost);
    await flushPromises();

    expect(useAppUpdate().updatedOpen.value).toBe(false);
    expect(useAppStore().updatePostInstall).toBeNull();
  });

  it("手动检查更新不触发已更新弹窗", async () => {
    wireInvokeSeam({
      defaults: {
        get_update_surface: "updater",
        app_build_info: { version: "1.2.3", platform: "macos", arch: "aarch64" },
        check_for_updates: { status: "update", version: "1.2.4", notes: "手动检查说明" },
      },
    });
    mount(UpdateReminderHost);
    await flushPromises();
    await useAppUpdate().checkManually();
    await flushPromises();

    expect(useAppUpdate().manualCheck.value.kind).toBe("available");
    expect(useAppUpdate().updatedOpen.value).toBe(false);
    expect(document.body.textContent).not.toContain("已更新到");
  });
});
