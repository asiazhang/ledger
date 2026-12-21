import { describe, it, expect, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent } from "vue";
import { useAppStore } from "@/stores/app";
import { useDevicePreferenceSync } from "@/composables/useDevicePreferenceSync";

const Host = defineComponent({
  setup() {
    useDevicePreferenceSync();
    return () => null;
  },
});

beforeEach(() => {
  wireInvokeSeam({
    overrides: {
      set_auto_backup_dir: () => Promise.resolve(),
      set_auto_execution_enabled: () => Promise.resolve(),
      set_auto_update_enabled: () => Promise.resolve(),
    },
  });
});

describe("useDevicePreferenceSync（启动回放 + 变更推送）", () => {
  it("启动回放：挂载即把 localStorage 恢复出的设备偏好推给后端", async () => {
    localStorage.setItem("backup_dir", '"/tmp/ledger-backups"');
    localStorage.setItem("auto_execution_enabled", "true");
    mount(Host);
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("set_auto_backup_dir", { dir: "/tmp/ledger-backups" });
    expect(mockInvoke).toHaveBeenCalledWith("set_auto_execution_enabled", { enabled: true });
  });

  it("自动执行开关默认关：未推送过的后端镜像收到 false（镜像默认关语义一致）", async () => {
    mount(Host);
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("set_auto_execution_enabled", { enabled: false });
  });

  it("变更推送：开关变更即再次推送，无需重启", async () => {
    const store = useAppStore();
    mount(Host);
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("set_auto_execution_enabled", { enabled: false });

    store.setAutoExecutionEnabled(true);
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("set_auto_execution_enabled", { enabled: true });

    store.setAutoExecutionEnabled(false);
    await flushPromises();
    expect(mockInvoke).toHaveBeenLastCalledWith("set_auto_execution_enabled", { enabled: false });
  });

  it("变更推送：备份目录变更同样再次推送（既有行为随接缝收口不回退）", async () => {
    const store = useAppStore();
    mount(Host);
    await flushPromises();
    expect(mockInvoke).toHaveBeenNthCalledWith(1, "set_auto_backup_dir", { dir: "" });

    store.setBackupDir("/Users/me/backups");
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("set_auto_backup_dir", { dir: "/Users/me/backups" });
  });
});

describe("useDevicePreferenceSync — 自动检查更新开关（issue #1431 / ADR-0124 决策 8）", () => {
  it("启动回放：新装默认开启，后端镜像收到 true（缺省开启语义一致）", async () => {
    mount(Host);
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("set_auto_update_enabled", { enabled: true });
  });

  it("启动回放：localStorage 恢复出的关闭态如实推送", async () => {
    localStorage.setItem("auto_update_enabled", "false");
    mount(Host);
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("set_auto_update_enabled", { enabled: false });
  });

  it("变更推送：开关变更即再次推送，无需重启", async () => {
    const store = useAppStore();
    mount(Host);
    await flushPromises();

    store.setAutoUpdateEnabled(false);
    await flushPromises();
    expect(mockInvoke).toHaveBeenLastCalledWith("set_auto_update_enabled", { enabled: false });

    store.setAutoUpdateEnabled(true);
    await flushPromises();
    expect(mockInvoke).toHaveBeenLastCalledWith("set_auto_update_enabled", { enabled: true });
  });
});

describe("自动执行推送失败回滚（#2571 低12）", () => {
  it("后端拒绝时回滚开关并弹错（删除回滚即红）", async () => {
    const { registerToastSink } = await import("@ledger/loadable");
    const { makeFakeSink } = await import("@ledger/test-support/toast-sink");
    const sink = makeFakeSink();
    registerToastSink(sink);
    wireInvokeSeam({
      overrides: {
        set_auto_backup_dir: () => Promise.resolve(),
        set_auto_execution_enabled: (args: Record<string, unknown>) =>
          (args as { enabled: boolean }).enabled
            ? Promise.reject(new Error("后端不可用"))
            : Promise.resolve(),
        set_auto_update_enabled: () => Promise.resolve(),
      },
    });
    const store = useAppStore();
    mount(Host);
    await flushPromises();
    store.setAutoExecutionEnabled(true);
    await flushPromises();
    expect(store.autoExecutionEnabled).toBe(false);
    expect(sink.error.mock.calls.length).toBeGreaterThan(0);
    expect(sink.error.mock.calls[0][0]).toContain("已恢复原状态");
  });
});
