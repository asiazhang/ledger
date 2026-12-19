import { describe, it, expect, vi, beforeEach } from "vitest";
import { lastInvokeArgs, mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { defineComponent } from "vue";
import { type UnlistenFn } from "@tauri-apps/api/event";
import type { AutoBackupState } from "@ledger/types";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
  save: vi.fn(),
  confirm: vi.fn(),
}));
vi.mock("@/backup/restart", () => ({ restartAppShortly: vi.fn() }));

import { useAppStore } from "@/stores/app";
import { restoreCrossModeWarningKey, useBackup } from "@/backup/useBackup";
import { restartAppShortly } from "@/backup/restart";
import { captureLastListener, mockListen } from "@ledger/test-support/listen-mock";
import type { BackupFileInfo } from "@ledger/types";

const autoBackupFile: BackupFileInfo = {
  file_name: "ledger-auto-20260217-093000.db.zip",
  path: "/Users/me/backups/ledger-auto-20260217-093000.db.zip",
  size_bytes: 4096,
  created_at: "2026-02-17T09:30:00Z",
  kind: "auto",
  encrypted: true,
  source_device_id: "dev-this",
  source_unknown: false,
};

const manualBackupFile: BackupFileInfo = {
  file_name: "ledger-backup-20260101-010101.db.zip",
  path: "/Users/me/backups/ledger-backup-20260101-010101.db.zip",
  size_bytes: 1024,
  created_at: "2026-01-01T01:01:01Z",
  kind: "manual",
  encrypted: false,
  source_device_id: null,
  source_unknown: true,
};

const ownBackupSecond: BackupFileInfo = {
  ...autoBackupFile,
  file_name: "ledger-auto-20260216-093000-dev-this.db.zip",
  path: "/Users/me/backups/ledger-auto-20260216-093000-dev-this.db.zip",
};
const ownBackupThird: BackupFileInfo = {
  ...autoBackupFile,
  file_name: "ledger-auto-20260215-093000-dev-this.db.zip",
  path: "/Users/me/backups/ledger-auto-20260215-093000-dev-this.db.zip",
};

const foreignBackup: BackupFileInfo = {
  ...autoBackupFile,
  file_name: "ledger-auto-20260210-093000-dev-other.db.zip",
  path: "/Users/me/backups/ledger-auto-20260210-093000-dev-other.db.zip",
  source_device_id: "dev-other",
};

const AUTO_STATE_OK: AutoBackupState = {
  enabled: true,
  last_backup_at: null,
  consecutive_failures: 0,
  failure_alerting: false,
};

function makeStub(initialList: BackupFileInfo[]) {
  let list: BackupFileInfo[] = initialList;
  let autoState: AutoBackupState = AUTO_STATE_OK;
  const listCalls = () => mockInvoke.mock.calls.filter(([cmd]) => cmd === "list_backups").length;

  wireInvokeSeam({
    overrides: {
      list_backups: () => Promise.resolve(list),
      get_auto_backup_state: () => Promise.resolve(autoState),
      set_auto_backup_enabled: { kept: 0, deleted: [], failed: [] },
      prune_backups: { kept: 0, deleted: [], failed: [] },
      get_book_fingerprint: () => Promise.resolve("fp-book-a"),
    },
  });

  return {
    listCalls,
    setList(next: BackupFileInfo[]) {
      list = next;
    },
    setAutoState(next: typeof autoState) {
      autoState = next;
    },
  };
}

function mountHost() {
  let backup!: ReturnType<typeof useBackup>;
  const Host = defineComponent({
    setup() {
      backup = useBackup();
      return () => null;
    },
  });
  const wrapper = mount(Host);
  return { backup, wrapper };
}

beforeEach(() => {
  useAppStore().setBackupDir("/Users/me/backups");
});

describe("useBackup 备份产物变更信号（issue #129）", () => {
  it("挂载时订阅 ledger:backups-changed（每次实例注册一次）", async () => {
    makeStub([]);

    const { wrapper } = mountHost();
    await flushPromises();

    expect(mockListen).toHaveBeenCalledTimes(1);
    expect(mockListen).toHaveBeenCalledWith("ledger:backups-changed", expect.any(Function));
    wrapper.unmount();
  });

  it("卸载时注销监听", async () => {
    makeStub([]);
    const unlisten = vi.fn();
    mockListen.mockResolvedValue(unlisten as unknown as UnlistenFn);

    const { wrapper } = mountHost();
    await flushPromises();
    wrapper.unmount();
    expect(unlisten).toHaveBeenCalled();
  });

  it("信号到达后自动刷新备份列表，无需手动刷新", async () => {
    const stub = makeStub([]);
    const readFire = captureLastListener();

    const { backup } = mountHost();
    await flushPromises();
    expect(backup.backups.value).toEqual([]);
    expect(stub.listCalls()).toBe(1);

    stub.setList([manualBackupFile, autoBackupFile]);
    readFire()?.();
    await flushPromises();

    expect(backup.backups.value.map((b) => b.file_name)).toEqual([
      "ledger-backup-20260101-010101.db.zip",
      "ledger-auto-20260217-093000.db.zip",
    ]);
    expect(stub.listCalls()).toBe(2);
  });

  it("信号到达后同步刷新自动备份状态展示", async () => {
    const stub = makeStub([]);
    const readFire = captureLastListener();

    const { backup } = mountHost();
    await flushPromises();
    expect(backup.autoBackupLastText.value).toBe("从未");

    stub.setAutoState({
      enabled: true,
      last_backup_at: "2026-02-17T09:30:00Z",
      consecutive_failures: 0,
      failure_alerting: false,
    });
    readFire()?.();
    await flushPromises();

    expect(backup.autoBackupLastText.value).toBe("2026-02-17 09:30");
  });
});

describe("useBackup 自动备份连续失败提示（issue #1456）", () => {
  it("连续失败达阈值：提示态与失败次数随状态刷新暴露", async () => {
    const stub = makeStub([]);
    const readFire = captureLastListener();

    const { backup } = mountHost();
    await flushPromises();
    expect(backup.autoBackupFailing.value).toBe(false);

    stub.setAutoState({
      enabled: true,
      last_backup_at: null,
      consecutive_failures: 3,
      failure_alerting: true,
    });
    readFire()?.();
    await flushPromises();

    expect(backup.autoBackupFailing.value).toBe(true);
    expect(backup.autoBackupFailures.value).toBe(3);
  });

  it("成功后清零：信号刷新到已清零状态时提示态解除（提示消失的数据源；清零接线在后端域层另有负向钉住）", async () => {
    const stub = makeStub([]);
    const readFire = captureLastListener();

    const { backup } = mountHost();
    await flushPromises();

    stub.setAutoState({
      enabled: true,
      last_backup_at: null,
      consecutive_failures: 3,
      failure_alerting: true,
    });
    readFire()?.();
    await flushPromises();
    expect(backup.autoBackupFailing.value).toBe(true);

    stub.setAutoState({
      enabled: true,
      last_backup_at: "2026-02-17T10:00:00Z",
      consecutive_failures: 0,
      failure_alerting: false,
    });
    readFire()?.();
    await flushPromises();

    expect(backup.autoBackupFailing.value).toBe(false);
    expect(backup.autoBackupFailures.value).toBe(0);
  });
});

describe("useBackup 来源列映射（issue #129）", () => {
  it("auto/manual 分别映射为 自动/手动 文案", async () => {
    makeStub([autoBackupFile, manualBackupFile]);
    const { backup } = mountHost();
    await flushPromises();

    expect(backup.backupRows.value.map((r) => r.source_text)).toEqual(["自动", "手动"]);
  });

  it("旧数据缺 kind 字段按手动回落（与后端兼容语义一致）", async () => {
    const legacy = manualBackupFile as Partial<BackupFileInfo>;
    delete legacy.kind;
    makeStub([legacy as BackupFileInfo]);
    const { backup } = mountHost();
    await flushPromises();

    expect(backup.backupRows.value[0].source_text).toBe("手动");
  });
});

describe("useBackup 加密语义（issue #572 / ADR-0075 决策 7）", () => {
  beforeEach(() => {
    vi.mocked(restartAppShortly).mockClear();
  });

  it("backupRows 透传 encrypted 标记（备份列表锁形标记的数据源）", async () => {
    makeStub([autoBackupFile, manualBackupFile]);
    const { backup } = mountHost();
    await flushPromises();

    expect(backup.backupRows.value.map((r) => r.encrypted)).toEqual([true, false]);
  });

  it("restoreCrossModeWarningKey：跨模式返回对应警告文案 key，同模式为 null", () => {
    expect(restoreCrossModeWarningKey(false, true)).toBe(
      "settings.data.msg.restoreToPlaintextWarn",
    );
    expect(restoreCrossModeWarningKey(true, false)).toBe(
      "settings.data.msg.restoreToEncryptedWarn",
    );
    expect(restoreCrossModeWarningKey(false, false)).toBeNull();
    expect(restoreCrossModeWarningKey(true, true)).toBeNull();
  });

  it("pickRestore：密文备份开启恢复意图并携带跨模式载荷", async () => {
    wireInvokeSeam({
      overrides: {
        list_backups: [],
        get_auto_backup_state: AUTO_STATE_OK,
        get_backup_meta: { kind: "manual", encrypted: true },
        get_encryption_status: { locked: false, file_encrypted: true },
      },
    });
    const { open } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(open).mockResolvedValue("/Users/me/backups/enc.db.zip");

    const { backup } = mountHost();
    await flushPromises();
    await backup.pickRestore();
    await flushPromises();

    expect(mockInvoke.mock.calls.filter(([c]) => c === "get_backup_meta")).toHaveLength(1);
    expect(backup.restoreIntent.value).toEqual({
      path: "/Users/me/backups/enc.db.zip",
      backupEncrypted: true,
      currentEncrypted: true,
    });
  });

  it("pickRestore：读取备份元数据失败报错且不开启弹窗", async () => {
    wireInvokeSeam({
      overrides: {
        list_backups: [],
        get_auto_backup_state: AUTO_STATE_OK,
        get_backup_meta: () => Promise.reject(new Error("bad zip")),
      },
    });
    const { open } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(open).mockResolvedValue("/Users/me/backups/broken.zip");

    const { backup } = mountHost();
    await flushPromises();
    await backup.pickRestore();
    await flushPromises();

    expect(backup.restoreIntent.value).toBeNull();
  });

  it("pickRestore：加密状态读取失败中止不开弹窗（不静默回落为明文）", async () => {
    wireInvokeSeam({
      overrides: {
        list_backups: [],
        get_auto_backup_state: AUTO_STATE_OK,
        get_backup_meta: { kind: "manual", encrypted: false },
        get_encryption_status: () => Promise.reject(new Error("status unavailable")),
      },
    });
    const { open } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(open).mockResolvedValue("/Users/me/backups/plain.db.zip");

    const { backup } = mountHost();
    await flushPromises();
    await backup.pickRestore();
    await flushPromises();

    expect(backup.restoreIntent.value).toBeNull();
  });

  it("confirmRestore：密文备份附带主口令，成功后关闭意图并重启", async () => {
    wireInvokeSeam({
      overrides: {
        list_backups: [],
        get_auto_backup_state: AUTO_STATE_OK,
        get_backup_meta: { kind: "manual", encrypted: true },
        get_encryption_status: { locked: false, file_encrypted: false },
        restore_backup: { schema_version: 12, restored_at: "2026-02-17T00:00:00Z" },
      },
    });
    const { open } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(open).mockResolvedValue("/Users/me/backups/enc.db.zip");

    const { backup } = mountHost();
    await flushPromises();
    await backup.pickRestore();
    await flushPromises();
    await backup.confirmRestore("pw");
    await flushPromises();

    const restoreCall = mockInvoke.mock.calls.find(([c]) => c === "restore_backup");
    expect(restoreCall?.[1]).toEqual({
      backupPath: "/Users/me/backups/enc.db.zip",
      passphrase: "pw",
    });
    expect(backup.restoreIntent.value).toBeNull();
    expect(restartAppShortly).toHaveBeenCalled();
  });

  it("confirmRestore：带安全副本路径时提示给路径与打开文件夹动作并延迟重启", async () => {
    const safetyPath = "/data/restore-safety-2026.db";
    wireInvokeSeam({
      overrides: {
        list_backups: [],
        get_auto_backup_state: AUTO_STATE_OK,
        get_backup_meta: { kind: "manual", encrypted: false },
        get_encryption_status: { locked: false, file_encrypted: false },
        restore_backup: {
          schema_version: 12,
          restored_at: "2026-02-17T00:00:00Z",
          safety_copy_path: safetyPath,
        },
        reveal_in_file_manager: () => Promise.resolve(undefined),
      },
    });
    const { open } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(open).mockResolvedValue("/Users/me/backups/plain.db.zip");
    const { messageApi } = await import("@ledger/test-support/message-mock");

    const { backup } = mountHost();
    await flushPromises();
    await backup.pickRestore();
    await flushPromises();
    await backup.confirmRestore("");
    await flushPromises();

    expect(restartAppShortly).toHaveBeenCalledWith(10000);
    const successCall = messageApi.success.mock.calls.at(-1);
    expect(successCall, "应发出成功提示").toBeTruthy();
    const render = successCall![0] as () => import("vue").VNode;
    expect(typeof render).toBe("function");
    const vnode = render();
    const children = vnode.children as unknown[];
    expect(String(children[0])).toContain(safetyPath);
    const button = children[2] as { props?: { onClick?: () => void } };
    expect(button.props?.onClick, "成功提示应含打开文件夹动作").toBeTypeOf("function");
    button.props!.onClick!();
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("reveal_in_file_manager", { path: safetyPath });
  });

  it("confirmRestore：明文备份不消费口令（passphrase 传 null）", async () => {
    wireInvokeSeam({
      overrides: {
        list_backups: [],
        get_auto_backup_state: AUTO_STATE_OK,
        get_backup_meta: { kind: "manual", encrypted: false },
        get_encryption_status: { locked: false, file_encrypted: false },
        restore_backup: { schema_version: 12, restored_at: "2026-02-17T00:00:00Z" },
      },
    });
    const { open } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(open).mockResolvedValue("/Users/me/backups/plain.db.zip");

    const { backup } = mountHost();
    await flushPromises();
    await backup.pickRestore();
    await flushPromises();
    await backup.confirmRestore("");
    await flushPromises();

    const restoreCall = mockInvoke.mock.calls.find(([c]) => c === "restore_backup");
    expect(restoreCall?.[1]).toEqual({
      backupPath: "/Users/me/backups/plain.db.zip",
      passphrase: null,
    });
  });

  it("confirmRestore：明文谎报实库为密文（后端报需口令）时，重输口令随请求上送", async () => {
    wireInvokeSeam({
      overrides: {
        list_backups: [],
        get_auto_backup_state: AUTO_STATE_OK,
        get_backup_meta: { kind: "manual", encrypted: false },
        get_encryption_status: { locked: false, file_encrypted: false },
        restore_backup: { schema_version: 12, restored_at: "2026-02-17T00:00:00Z" },
      },
    });
    const { open } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(open).mockResolvedValue("/Users/me/backups/lied-plain.db.zip");

    const { backup } = mountHost();
    await flushPromises();
    await backup.pickRestore();
    await flushPromises();
    await backup.confirmRestore("real-pw");
    await flushPromises();

    const restoreCall = mockInvoke.mock.calls.find(([c]) => c === "restore_backup");
    expect(restoreCall?.[1]).toEqual({
      backupPath: "/Users/me/backups/lied-plain.db.zip",
      passphrase: "real-pw",
    });
  });

  it("confirmRestore：失败不关弹窗（口令错误可就地重试）", async () => {
    wireInvokeSeam({
      overrides: {
        list_backups: [],
        get_auto_backup_state: AUTO_STATE_OK,
        get_backup_meta: { kind: "manual", encrypted: true },
        get_encryption_status: { locked: false, file_encrypted: false },
        restore_backup: () =>
          Promise.reject({
            kind: "Coded",
            code: "encryption.passphrase-incorrect",
            message: "口令错误或文件损坏，请重试",
          }),
      },
    });
    const { open } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(open).mockResolvedValue("/Users/me/backups/enc.db.zip");

    const { backup } = mountHost();
    await flushPromises();
    await backup.pickRestore();
    await flushPromises();
    await expect(backup.confirmRestore("wrong")).rejects.toBeTruthy();
    await flushPromises();

    expect(backup.restoreIntent.value).not.toBeNull();
  });
});

describe("useBackup 手动清理确认弹窗（issue #652 / ADR-0078）", () => {
  function stubThreeBackups() {
    useAppStore().setBackupMaxCount(1);
    wireInvokeSeam({
      overrides: {
        list_backups: [
          autoBackupFile,
          ownBackupSecond,
          ownBackupThird,
          manualBackupFile,
          foreignBackup,
        ],
        get_auto_backup_state: AUTO_STATE_OK,
        get_device_id: "dev-this",
        prune_backups: { kept: 1, deleted: ["/a", "/b"], failed: [] },
      },
    });
  }

  it("manualPrune 超上限：开启 warning 级确认弹窗并锁定待删数量（只统计本设备桶），不立即删除", async () => {
    stubThreeBackups();
    const { backup } = mountHost();
    await flushPromises();

    await backup.manualPrune();
    expect(backup.pruneConfirmShow.value).toBe(true);
    expect(backup.pruneExcess.value).toBe(2);
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "prune_backups")).toBe(false);
  });

  it("confirmPrune：执行清理并关闭弹窗（pruning 期间加载态收口在封装 submitting）", async () => {
    stubThreeBackups();
    const { backup } = mountHost();
    await flushPromises();
    await backup.manualPrune();

    const p = backup.confirmPrune();
    await flushPromises();
    await p;
    expect(backup.pruneConfirmShow.value).toBe(false);
    expect(
      mockInvoke.mock.calls.some(
        ([cmd, args]) => cmd === "prune_backups" && (args as any)?.keep === 1,
      ),
    ).toBe(true);
  });

  it("cancelPrune：仅关弹窗，零删除副作用", async () => {
    stubThreeBackups();
    const { backup } = mountHost();
    await flushPromises();
    await backup.manualPrune();

    backup.cancelPrune();
    await flushPromises();
    expect(backup.pruneConfirmShow.value).toBe(false);
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "prune_backups")).toBe(false);
  });

  it("未超上限：info 提示不开弹窗", async () => {
    wireInvokeSeam({
      overrides: {
        list_backups: [manualBackupFile],
        get_auto_backup_state: AUTO_STATE_OK,
        get_device_id: "dev-this",
      },
    });
    const { backup } = mountHost();
    await flushPromises();

    await backup.manualPrune();
    expect(backup.pruneConfirmShow.value).toBe(false);
  });

  it("待删数量与后端清理桶镜像一致（spec #1982 review：桶谓词漂移防护）", async () => {
    const mirrorPrune = (files: BackupFileInfo[], deviceId: string, keep: number) => {
      const bucket = files.filter((f) => f.source_device_id === deviceId);
      const excess = Math.max(0, bucket.length - keep);
      return { kept: bucket.length - excess, deleted: bucket.slice(-excess).map((f) => f.path) };
    };

    const files = [
      autoBackupFile,
      ownBackupSecond,
      ownBackupThird,
      manualBackupFile,
      foreignBackup,
    ];
    useAppStore().setBackupMaxCount(1);
    wireInvokeSeam({
      overrides: {
        list_backups: files,
        get_auto_backup_state: AUTO_STATE_OK,
        get_device_id: "dev-this",
        prune_backups: (args) =>
          mirrorPrune(files, "dev-this", (args?.keep as number | undefined) ?? 0),
      },
    });
    const { backup } = mountHost();
    await flushPromises();

    await backup.manualPrune();
    expect(backup.pruneConfirmShow.value).toBe(true);
    const backendResult = mirrorPrune(files, "dev-this", 1);
    expect(backendResult.deleted.length).toBeGreaterThan(0);
    expect(backup.pruneExcess.value).toBe(backendResult.deleted.length);
    await backup.confirmPrune();
    await flushPromises();
    expect(lastInvokeArgs("prune_backups")).toMatchObject({ dir: "/Users/me/backups", keep: 1 });
  });
});

describe("useBackup 手动备份按账本分域（issue #836）", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: new Date(2026, 1, 17, 9, 30, 5) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("一键备份默认名携带账本指纹（产物互不覆盖，issue #1985）", async () => {
    makeStub([]);
    const { save } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(save).mockResolvedValue(
      "/Users/me/backups/ledger-backup-20260217-093005-fp-book-a.db.zip",
    );
    wireInvokeSeam({
      overrides: {
        create_backup: {
          path: "/Users/me/backups/ledger-backup-20260217-093005-fp-book-a.db.zip",
          size_bytes: 1,
          schema_version: 24,
          created_at: "2026-02-17T09:30:05Z",
        },
        get_book_fingerprint: () => Promise.resolve("fp-book-a"),
      },
    });

    const { backup } = mountHost();
    await flushPromises();
    expect(backup.bookFingerprint.value).toBe("fp-book-a");

    await backup.backupOnce();
    await flushPromises();
    const call = mockInvoke.mock.calls.filter(([c]) => c === "create_backup").at(-1);
    expect(call![1]).toEqual({
      targetPath: "/Users/me/backups/ledger-backup-20260217-093005-fp-book-a.db.zip",
    });
  });

  it("账本指纹不可用时退化为无标识旧命名（产物仍可靠）", async () => {
    wireInvokeSeam({
      overrides: {
        list_backups: () => Promise.resolve([]),
        get_auto_backup_state: () => Promise.resolve(AUTO_STATE_OK),
        get_book_fingerprint: () => Promise.reject(new Error("db unavailable")),
        create_backup: {
          path: "/Users/me/backups/ledger-backup-20260217-093005.db.zip",
          size_bytes: 1,
          schema_version: 24,
          created_at: "2026-02-17T09:30:05Z",
        },
      },
    });
    const { save } = await import("@tauri-apps/plugin-dialog");
    vi.mocked(save).mockResolvedValue("/Users/me/backups/ledger-backup-20260217-093005.db.zip");

    const { backup } = mountHost();
    await flushPromises();
    expect(backup.bookFingerprint.value).toBeNull();

    await backup.backupOnce();
    await flushPromises();
    const call = mockInvoke.mock.calls.filter(([c]) => c === "create_backup").at(-1);
    expect(call![1]).toEqual({
      targetPath: "/Users/me/backups/ledger-backup-20260217-093005.db.zip",
    });
  });
});
