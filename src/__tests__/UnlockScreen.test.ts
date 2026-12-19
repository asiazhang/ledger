import { describe, it, expect, vi, beforeEach } from "vitest";
import { mockInvoke, wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { mount, flushPromises } from "@vue/test-utils";
import { findButton, findButtonByTestId, findBodyButtonByTestId } from "@ledger/test-support/dom";

vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(),
}));
const restartAppShortly = vi.fn();
vi.mock("@/backup/restart", () => ({ restartAppShortly: () => restartAppShortly() }));

import { open } from "@tauri-apps/plugin-dialog";
import UnlockScreen from "@/backup/UnlockScreen.vue";
import {
  AUTO_UNLOCK_TIMEOUT_MS,
  STARTUP_TIMEOUT_MS,
  useEncryptionGate,
} from "@/backup/useEncryptionGate";
import { useAppStore } from "@/stores/app";

const mockOpen = vi.mocked(open);

beforeEach(() => {
  mockOpen.mockReset();
  restartAppShortly.mockClear();
  const gate = useEncryptionGate();
  gate.locked.value = null;
  gate.bootFailed.value = false;
  gate.rememberSupport.value = null;
  localStorage.removeItem("remember_passphrase");
});

function bodyButton(testid: string): HTMLButtonElement {
  const btn = findBodyButtonByTestId(testid);
  if (!btn) throw new Error(`未找到 testid=${testid} 的按钮`);
  return btn.element;
}

async function mountWithProbe(
  locked: boolean,
  overrides: Record<string, (args?: Record<string, unknown>) => unknown> = {},
) {
  wireInvokeSeam({
    overrides: {
      get_boot_status: () =>
        Promise.resolve({
          phase: locked ? ("locked" as const) : ("ready" as const),
          error_code: null,
        }),
      ...overrides,
    },
  });
  const gate = useEncryptionGate();
  const probePromise = gate.probe();
  const wrapper = mount(UnlockScreen);
  await probePromise;
  await flushPromises();
  return { wrapper, locked: gate.locked };
}

describe("UnlockScreen.vue（加密锁定门·解锁屏流程）", () => {
  it("锁定时挂载解锁屏：标题、口令输入与解锁按钮就位", async () => {
    const { wrapper } = await mountWithProbe(true);
    const html = wrapper.html();
    expect(html).toContain("账本已加密");
    expect(html).toContain("主口令");
    expect(findButton(wrapper, "解锁")).toBeTruthy();
    expect(html).not.toContain("仪表盘");
  });

  it("探测失败：按锁定处理（fail-closed），解锁屏仍渲染而非主界面", async () => {
    wireInvokeSeam({
      overrides: {
        get_boot_status: () => Promise.reject(new Error("invoke 失败")),
      },
    });
    const { probe, locked } = useEncryptionGate();
    const probePromise = probe();
    const wrapper = mount(UnlockScreen);
    await probePromise;
    await flushPromises();
    expect(locked.value).toBe(true);
    expect(wrapper.html()).toContain("账本已加密");
  });

  it("探测超时（issue #2312）：启动探测长时间无响应直接进启动失败屏，而非无限停在占位", async () => {
    vi.useFakeTimers();
    try {
      wireInvokeSeam({
        overrides: {
          get_boot_status: () => new Promise(() => {}),
        },
      });
      const gate = useEncryptionGate();
      const probePromise = gate.probe();
      vi.advanceTimersByTime(STARTUP_TIMEOUT_MS);
      await probePromise;
      await flushPromises();
      expect(gate.bootFailed.value).toBe(true);
      expect(gate.locked.value).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("提交失败（issue #2312）：错误区 aria-live 可播报，焦点回输入框并全选已输内容便于直接改写重试", async () => {
    wireInvokeSeam({
      overrides: {
        get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
        unlock_encryption: () =>
          Promise.reject({
            kind: "Invalid",
            message: "口令错误或文件损坏，请重试",
            code: "encryption.passphrase-incorrect",
          }),
      },
    });
    const { probe } = useEncryptionGate();
    const probePromise = probe();
    const wrapper = mount(UnlockScreen, { attachTo: document.body });
    await probePromise;
    await flushPromises();

    await wrapper.find("input").setValue("错误口令");
    await findButton(wrapper, "解锁")!.trigger("click");
    await flushPromises();

    expect(wrapper.html()).toContain('aria-live="polite"');
    expect(wrapper.html()).toContain("口令错误或文件损坏，请重试");
    const inputEl = wrapper.find("input").element as HTMLInputElement;
    expect(document.activeElement).toBe(inputEl);
    expect(inputEl.selectionStart).toBe(0);
    expect(inputEl.selectionEnd).toBe("错误口令".length);
    wrapper.unmount();
  });

  it("解锁成功：调用 unlock_encryption 携带口令，状态翻转为已解锁", async () => {
    wireInvokeSeam({
      overrides: {
        get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
        unlock_encryption: (args) => {
          expect(args?.passphrase).toBe("口令①");
          return Promise.resolve({ relocated: false });
        },
      },
    });
    const { probe, locked } = useEncryptionGate();
    const probePromise = probe();
    const wrapper = mount(UnlockScreen);
    await probePromise;
    await flushPromises();

    const input = wrapper.find("input");
    await input.setValue("口令①");
    await findButton(wrapper, "解锁")!.trigger("click");
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("unlock_encryption", { passphrase: "口令①" });
    expect(locked.value).toBe(false);
  });

  it("错误口令：提示「口令错误或文件损坏」合并口径（issue #603），状态保持锁定可无限重试", async () => {
    wireInvokeSeam({
      overrides: {
        get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
        unlock_encryption: () =>
          Promise.reject({
            kind: "Invalid",
            message: "口令错误或文件损坏，请重试",
            code: "encryption.passphrase-incorrect",
          }),
      },
    });
    const { probe, locked } = useEncryptionGate();
    const probePromise = probe();
    const wrapper = mount(UnlockScreen);
    await probePromise;
    await flushPromises();

    const input = wrapper.find("input");
    await input.setValue("错误口令");
    await findButton(wrapper, "解锁")!.trigger("click");
    await flushPromises();
    const html = wrapper.html();
    expect(html).toContain("口令错误或文件损坏，请重试");
    expect(locked.value).toBe(true);

    await input.setValue("再试一次");
    const button = findButton(wrapper, "解锁")!;
    expect((button.element as HTMLButtonElement).disabled).toBe(false);
  });

  it("文件损坏码透出专属损坏提示，与合并口径并存（凭口令打开成功但完整性检查失败）", async () => {
    wireInvokeSeam({
      overrides: {
        get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
        unlock_encryption: () =>
          Promise.reject({
            kind: "Invalid",
            message: "数据库文件损坏，无法通过完整性检查",
            code: "encryption.db-corrupt",
          }),
      },
    });
    const { probe } = useEncryptionGate();
    const probePromise = probe();
    const wrapper = mount(UnlockScreen);
    await probePromise;
    await flushPromises();

    await wrapper.find("input").setValue("口令");
    await findButton(wrapper, "解锁")!.trigger("click");
    await flushPromises();
    expect(wrapper.html()).toContain("数据库文件损坏");
    expect(wrapper.html()).not.toContain("口令错误或文件损坏");
  });

  it("解锁遇 boot.schema-drift：结构异常专属文案按码呈现，不与口令错误/库损坏混用，逃生门可达（issue #994）", async () => {
    wireInvokeSeam({
      overrides: {
        get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
        unlock_encryption: () =>
          Promise.reject({
            kind: "Invalid",
            message: "数据库结构异常，可从备份恢复或重置",
            code: "boot.schema-drift",
          }),
      },
    });
    const { probe, locked } = useEncryptionGate();
    const probePromise = probe();
    const wrapper = mount(UnlockScreen);
    await probePromise;
    await flushPromises();

    await wrapper.find("input").setValue("口令");
    await findButton(wrapper, "解锁")!.trigger("click");
    await flushPromises();
    const html = wrapper.html();
    expect(html).toContain("数据库结构异常，可从备份恢复或重置");
    expect(html).not.toContain("口令错误或文件损坏");
    expect(html).not.toContain("数据库文件损坏，无法通过完整性检查");
    expect(locked.value).toBe(true);
    expect(findButton(wrapper, "从备份文件恢复")).toBeTruthy();
    expect(findButton(wrapper, "忘记口令")).toBeTruthy();
  });

  it("解锁时补做了搬迁：成功提示后触发应用重启（Restore 同型重启语义）", async () => {
    vi.useFakeTimers();
    try {
      wireInvokeSeam({
        overrides: {
          get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
          unlock_encryption: () => Promise.resolve({ relocated: true }),
        },
      });
      const { probe } = useEncryptionGate();
      const probePromise = probe();
      const wrapper = mount(UnlockScreen);
      await probePromise;
      await flushPromises();

      await wrapper.find("input").setValue("口令");
      await findButton(wrapper, "解锁")!.trigger("click");
      await flushPromises();
      vi.advanceTimersByTime(900);
      await flushPromises();
      expect(restartAppShortly).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("忘记口令入口常驻：不解锁也能直达逃生门", async () => {
    const { wrapper } = await mountWithProbe(true);
    const forgot = findButton(wrapper, "忘记口令");
    expect(forgot).toBeTruthy();
  });

  it("点击入口先弹 error 级应用内确认弹窗（不再有系统原生对话框），后果说明在场，二次确认才重置", async () => {
    const { wrapper, locked } = await mountWithProbe(true, {
      reset_after_forgotten_passphrase: () => Promise.resolve(),
    });

    await findButton(wrapper, "忘记口令")!.trigger("click");
    await flushPromises();
    expect(document.body.textContent).toContain("不可恢复");
    expect(document.body.textContent).toContain("密文副本");
    expect(document.body.textContent).toContain("ledger.db.bak");
    expect(document.body.textContent).toContain("sync.db.bak");
    expect(document.body.textContent).toContain("账本数据目录");
    const alert = document.body.querySelector(".n-modal .n-alert");
    expect(alert, "红色警示块应存在").toBeTruthy();
    expect(alert!.querySelector(".n-text--strong"), "后果句应加粗").toBeTruthy();
    expect(bodyButton("danger-confirm").className).toContain("n-button--error-type");

    bodyButton("danger-confirm").click();
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("reset_after_forgotten_passphrase");
    expect(locked.value).toBe(false);
  });

  it("后果说明后取消：留在解锁屏，不发起重置", async () => {
    const { wrapper, locked } = await mountWithProbe(true, {
      reset_after_forgotten_passphrase: () => Promise.resolve(),
    });

    await findButton(wrapper, "忘记口令")!.trigger("click");
    await flushPromises();
    bodyButton("danger-cancel").click();
    await flushPromises();
    expect(mockInvoke.mock.calls.some(([cmd]) => cmd === "reset_after_forgotten_passphrase")).toBe(
      false,
    );
    expect(locked.value).toBe(true);
    expect(wrapper.html()).toContain("账本已加密");
  });

  it("重置失败：错误文案透传，保持锁定可重试", async () => {
    const { wrapper, locked } = await mountWithProbe(true, {
      reset_after_forgotten_passphrase: () =>
        Promise.reject({
          kind: "Db",
          message: "数据库文件不存在或为空",
          code: "encryption.db-missing",
        }),
    });

    await findButton(wrapper, "忘记口令")!.trigger("click");
    await flushPromises();
    bodyButton("danger-confirm").click();
    await flushPromises();
    expect(wrapper.html()).toContain("数据库文件不存在或为空");
    expect(locked.value).toBe(true);
  });
});

describe("UnlockScreen.vue 本机记住主口令（issue #574）", () => {
  function findRememberCheckbox(wrapper: ReturnType<typeof mount>) {
    return wrapper.find(".n-checkbox");
  }

  it("记住开启 + 平台支持：挂载即凭缓存自动解锁，成功后翻转为已解锁", async () => {
    wireInvokeSeam({
      overrides: {
        get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
        get_remember_passphrase_support: () => Promise.resolve({ supported: true }),
        unlock_with_remembered_passphrase: () => Promise.resolve({ relocated: false }),
      },
    });
    useAppStore().setRememberPassphrase(true);
    const { probe, locked } = useEncryptionGate();
    const probePromise = probe();
    mount(UnlockScreen);
    await probePromise;
    await flushPromises();

    expect(mockInvoke).toHaveBeenCalledWith("unlock_with_remembered_passphrase");
    expect(locked.value).toBe(false);
  });

  it("记住开启但平台不支持：不触发自动解锁，回退手输并隐藏记住复选项", async () => {
    wireInvokeSeam({
      overrides: {
        get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
        get_remember_passphrase_support: () => Promise.resolve({ supported: false }),
      },
    });
    useAppStore().setRememberPassphrase(true);
    const { probe, locked } = useEncryptionGate();
    const probePromise = probe();
    const wrapper = mount(UnlockScreen);
    await probePromise;
    await flushPromises();

    expect(mockInvoke).not.toHaveBeenCalledWith("unlock_with_remembered_passphrase");
    expect(locked.value).toBe(true);
    expect(wrapper.html()).toContain("账本已加密");
    expect(wrapper.html()).not.toContain("在本机记住主口令");
  });

  it("自动解锁失败（无缓存）：回退手输，提示本地化且口令输入可交互", async () => {
    wireInvokeSeam({
      overrides: {
        get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
        get_remember_passphrase_support: () => Promise.resolve({ supported: true }),
        unlock_with_remembered_passphrase: () =>
          Promise.reject({
            kind: "Invalid",
            message: "本机没有缓存的主口令，请手动输入",
            code: "encryption.remember-no-cache",
          }),
      },
    });
    useAppStore().setRememberPassphrase(true);
    const { probe, locked } = useEncryptionGate();
    const probePromise = probe();
    const wrapper = mount(UnlockScreen);
    await probePromise;
    await flushPromises();

    expect(locked.value).toBe(true);
    expect(wrapper.html()).toContain("本机没有缓存的主口令");
    expect(wrapper.find("input").exists()).toBe(true);
  });

  it("自动解锁有界等待（issue #644）：超时回退手输并提示，不无限停在加载态", async () => {
    vi.useFakeTimers();
    try {
      wireInvokeSeam({
        overrides: {
          get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
          get_remember_passphrase_support: () => Promise.resolve({ supported: true }),
          unlock_with_remembered_passphrase: () => new Promise(() => {}),
        },
      });
      useAppStore().setRememberPassphrase(true);
      const { probe, locked } = useEncryptionGate();
      const probePromise = probe();
      const wrapper = mount(UnlockScreen);
      await probePromise;
      await flushPromises();

      expect(wrapper.html()).toContain("正在尝试自动解锁");
      expect(wrapper.html()).not.toContain("账本已加密");
      vi.advanceTimersByTime(AUTO_UNLOCK_TIMEOUT_MS);
      await flushPromises();

      expect(locked.value).toBe(true);
      expect(wrapper.html()).toContain("账本已加密");
      expect(wrapper.html()).toContain("自动解锁超时");
      expect(wrapper.find("input").exists()).toBe(true);
      expect(findButton(wrapper, "从备份文件恢复")).toBeTruthy();
      expect(findButton(wrapper, "忘记口令")).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });

  it("自动解锁等待期逃生门（issue #2312）：点「改用手动输入口令」立即回退手输，不必等满 30 秒超时", async () => {
    vi.useFakeTimers();
    try {
      wireInvokeSeam({
        overrides: {
          get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
          get_remember_passphrase_support: () => Promise.resolve({ supported: true }),
          unlock_with_remembered_passphrase: () => new Promise(() => {}),
        },
      });
      useAppStore().setRememberPassphrase(true);
      const { probe, locked } = useEncryptionGate();
      const probePromise = probe();
      const wrapper = mount(UnlockScreen);
      await probePromise;
      await flushPromises();

      expect(wrapper.html()).toContain("正在尝试自动解锁");
      const escape = findButtonByTestId(wrapper, "unlock-auto-escape");
      expect(escape, "逃生门按钮应在自动解锁等待期可达").toBeTruthy();
      await escape!.trigger("click");
      await flushPromises();

      expect(locked.value).toBe(true);
      expect(wrapper.html()).toContain("账本已加密");
      expect(wrapper.html()).not.toContain("自动解锁超时");
      expect(wrapper.find("input").exists()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("逃生门后自动解锁迟到成功：仍复核后端就绪翻门进入（提前结束等待不丢结果）", async () => {
    vi.useFakeTimers();
    try {
      let resolveUnlock!: (v: { relocated: boolean }) => void;
      let bootProbeCount = 0;
      wireInvokeSeam({
        overrides: {
          get_boot_status: () => {
            bootProbeCount += 1;
            return Promise.resolve({
              phase: bootProbeCount >= 2 ? ("ready" as const) : ("locked" as const),
              error_code: null,
            });
          },
          get_remember_passphrase_support: () => Promise.resolve({ supported: true }),
          unlock_with_remembered_passphrase: () =>
            new Promise((resolve) => {
              resolveUnlock = resolve;
            }),
        },
      });
      useAppStore().setRememberPassphrase(true);
      const { probe, locked } = useEncryptionGate();
      const probePromise = probe();
      const wrapper = mount(UnlockScreen);
      await probePromise;
      await flushPromises();

      await findButtonByTestId(wrapper, "unlock-auto-escape")!.trigger("click");
      await flushPromises();
      expect(locked.value).toBe(true);
      expect(wrapper.html()).toContain("账本已加密");

      resolveUnlock({ relocated: false });
      await flushPromises();
      expect(locked.value).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("超时后自动解锁迟到成功：复核后端就绪仍翻门进入（等待有界、结果不丢，issue #644）", async () => {
    vi.useFakeTimers();
    try {
      let resolveUnlock!: (v: { relocated: boolean }) => void;
      let bootProbeCount = 0;
      wireInvokeSeam({
        overrides: {
          get_boot_status: () => {
            bootProbeCount += 1;
            return Promise.resolve({
              phase: bootProbeCount >= 2 ? ("ready" as const) : ("locked" as const),
              error_code: null,
            });
          },
          get_remember_passphrase_support: () => Promise.resolve({ supported: true }),
          unlock_with_remembered_passphrase: () =>
            new Promise((resolve) => {
              resolveUnlock = resolve;
            }),
        },
      });
      useAppStore().setRememberPassphrase(true);
      const { probe, locked } = useEncryptionGate();
      const probePromise = probe();
      mount(UnlockScreen);
      await probePromise;
      await flushPromises();

      vi.advanceTimersByTime(AUTO_UNLOCK_TIMEOUT_MS);
      await flushPromises();
      expect(locked.value).toBe(true);

      resolveUnlock({ relocated: false });
      await flushPromises();
      expect(locked.value).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("迟到成功但后端已重回锁定：相位守卫拦下，不翻转前端门（不遮蔽真实锁定态，issue #644 审查）", async () => {
    vi.useFakeTimers();
    try {
      let resolveUnlock!: (v: { relocated: boolean }) => void;
      wireInvokeSeam({
        overrides: {
          get_boot_status: () => Promise.resolve({ phase: "locked" as const, error_code: null }),
          get_remember_passphrase_support: () => Promise.resolve({ supported: true }),
          unlock_with_remembered_passphrase: () =>
            new Promise((resolve) => {
              resolveUnlock = resolve;
            }),
        },
      });
      useAppStore().setRememberPassphrase(true);
      const { probe, locked } = useEncryptionGate();
      const probePromise = probe();
      const wrapper = mount(UnlockScreen);
      await probePromise;
      await flushPromises();

      vi.advanceTimersByTime(AUTO_UNLOCK_TIMEOUT_MS);
      await flushPromises();
      expect(locked.value).toBe(true);

      resolveUnlock({ relocated: false });
      await flushPromises();
      expect(locked.value).toBe(true);
      expect(wrapper.html()).toContain("账本已加密");
    } finally {
      vi.useRealTimers();
    }
  });

  it("自动解锁补做了搬迁：成功提示后触发应用重启（Restore 同型重启语义）", async () => {
    vi.useFakeTimers();
    try {
      wireInvokeSeam({
        overrides: {
          get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
          get_remember_passphrase_support: () => Promise.resolve({ supported: true }),
          unlock_with_remembered_passphrase: () => Promise.resolve({ relocated: true }),
        },
      });
      useAppStore().setRememberPassphrase(true);
      const { probe } = useEncryptionGate();
      const probePromise = probe();
      mount(UnlockScreen);
      await probePromise;
      await flushPromises();

      vi.advanceTimersByTime(900);
      await flushPromises();
      expect(restartAppShortly).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("自动解锁失败（生物认证取消）：回退手输并提示取消", async () => {
    wireInvokeSeam({
      overrides: {
        get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
        get_remember_passphrase_support: () => Promise.resolve({ supported: true }),
        unlock_with_remembered_passphrase: () =>
          Promise.reject({
            kind: "Invalid",
            message: "生物认证已取消，请手动输入主口令",
            code: "encryption.remember-biometric-cancelled",
          }),
      },
    });
    useAppStore().setRememberPassphrase(true);
    const { probe, locked } = useEncryptionGate();
    const probePromise = probe();
    const wrapper = mount(UnlockScreen);
    await probePromise;
    await flushPromises();

    expect(wrapper.html()).toContain("生物认证已取消");
    expect(locked.value).toBe(true);
  });

  it("手动解锁勾选记住：解锁后缓存主口令并置偏好开", async () => {
    wireInvokeSeam({
      overrides: {
        get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
        get_remember_passphrase_support: () => Promise.resolve({ supported: true }),
        unlock_encryption: (args) => {
          expect(args?.passphrase).toBe("口令①");
          return Promise.resolve({ relocated: false });
        },
        set_remember_passphrase: (args) => {
          expect(args?.passphrase).toBe("口令①");
          return Promise.resolve();
        },
      },
    });
    const { probe, locked } = useEncryptionGate();
    const probePromise = probe();
    const wrapper = mount(UnlockScreen);
    await probePromise;
    await flushPromises();

    await findRememberCheckbox(wrapper).trigger("click");
    await wrapper.find("input").setValue("口令①");
    await findButton(wrapper, "解锁")!.trigger("click");
    await flushPromises();

    expect(mockInvoke).toHaveBeenCalledWith("set_remember_passphrase", { passphrase: "口令①" });
    expect(useAppStore().rememberPassphrase).toBe(true);
    expect(locked.value).toBe(false);
  });

  it("手动解锁取消记住：解锁后清缓存并置偏好关", async () => {
    wireInvokeSeam({
      overrides: {
        get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
        get_remember_passphrase_support: () => Promise.resolve({ supported: true }),
        unlock_encryption: () => Promise.resolve({ relocated: false }),
        clear_remember_passphrase: () => Promise.resolve(),
      },
    });
    const { probe, locked } = useEncryptionGate();
    const probePromise = probe();
    const wrapper = mount(UnlockScreen);
    await probePromise;
    await flushPromises();

    await wrapper.find("input").setValue("口令");
    await findButton(wrapper, "解锁")!.trigger("click");
    await flushPromises();

    expect(mockInvoke).toHaveBeenCalledWith("clear_remember_passphrase");
    expect(useAppStore().rememberPassphrase).toBe(false);
    expect(locked.value).toBe(false);
  });
});

describe("UnlockScreen.vue 从备份文件恢复入口（issue #603）", () => {
  function entryButton(wrapper: ReturnType<typeof mount>) {
    return findButtonByTestId(wrapper, "unlock-restore-open");
  }

  function modalEl(wrapper: ReturnType<typeof mount>, testid: string) {
    return wrapper.find(`[data-testid="${testid}"]`);
  }

  async function waitModal() {
    await flushPromises();
    await new Promise((resolve) => setTimeout(resolve, 50));
    await flushPromises();
  }

  async function typePassphrase(wrapper: ReturnType<typeof mount>, value: string) {
    const input = modalEl(wrapper, "restore-passphrase").find("input");
    await input.setValue(value);
    await flushPromises();
  }

  async function mountWithRestore(
    backupPath: string,
    overrides: Record<string, (args?: Record<string, unknown>) => unknown> = {},
  ) {
    mockOpen.mockResolvedValue(backupPath);
    wireInvokeSeam({
      overrides: {
        get_boot_status: () => Promise.resolve({ phase: "locked", error_code: null }),
        get_backup_meta: () => Promise.resolve({ kind: "manual", encrypted: false }),
        get_encryption_status: () => Promise.resolve({ locked: true, file_encrypted: true }),
        restore_backup: () =>
          Promise.resolve({ schema_version: 42, restored_at: "2026-09-06T00:00:00Z" }),
        ...overrides,
      },
    });
    const gate = useEncryptionGate();
    const probePromise = gate.probe();
    const wrapper = mount(UnlockScreen, {
      global: { stubs: { teleport: true } },
    });
    await probePromise;
    await flushPromises();
    return { wrapper, gate };
  }

  it("恢复入口常驻：与「忘记口令」并列可见", async () => {
    const { wrapper } = await mountWithRestore("/tmp/plain.db.zip");
    expect(findButton(wrapper, "从备份文件恢复")).toBeTruthy();
    expect(findButton(wrapper, "忘记口令")).toBeTruthy();
  });

  it("明文备份跨模式（密文库 → 明文）：警告照常出现，确认后恢复并自动重启进入恢复后的数据", async () => {
    const { wrapper } = await mountWithRestore("/tmp/plain.db.zip");
    await entryButton(wrapper)!.trigger("click");
    await waitModal();

    expect(mockInvoke.mock.calls.some(([c]) => c === "get_backup_meta")).toBe(true);
    expect(mockInvoke.mock.calls.some(([c]) => c === "get_encryption_status")).toBe(true);
    expect(wrapper.text()).toContain("加密模式不一致");
    expect(modalEl(wrapper, "restore-passphrase").exists()).toBe(false);
    expect(mockInvoke.mock.calls.some(([c]) => c === "restore_backup")).toBe(false);

    await modalEl(wrapper, "restore-confirm")!.trigger("click");
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("restore_backup", {
      backupPath: "/tmp/plain.db.zip",
      passphrase: null,
    });
    expect(restartAppShortly).toHaveBeenCalledTimes(1);
  });

  it("密文备份上下文口令自动试开：手输过的口令随确认上送，无需重复输入", async () => {
    const { wrapper } = await mountWithRestore("/tmp/enc.db.zip", {
      get_backup_meta: () => Promise.resolve({ kind: "manual", encrypted: true }),
    });
    await wrapper.find("input").setValue("typed-pw");
    await entryButton(wrapper)!.trigger("click");
    await waitModal();

    expect(modalEl(wrapper, "restore-passphrase").exists()).toBe(false);
    await modalEl(wrapper, "restore-confirm")!.trigger("click");
    await flushPromises();
    expect(mockInvoke).toHaveBeenCalledWith("restore_backup", {
      backupPath: "/tmp/enc.db.zip",
      passphrase: "typed-pw",
    });
    expect(restartAppShortly).toHaveBeenCalledTimes(1);
  });

  it("上下文口令试开失败：口令框显出可就地重输（合并口径文案），重输成功后自动重启", async () => {
    let failFirst = true;
    const { wrapper } = await mountWithRestore("/tmp/enc.db.zip", {
      get_backup_meta: () => Promise.resolve({ kind: "manual", encrypted: true }),
      restore_backup: () =>
        failFirst
          ? Promise.reject({
              kind: "Coded",
              code: "encryption.passphrase-incorrect",
              message: "口令错误或文件损坏，请重试",
            })
          : Promise.resolve({ schema_version: 42, restored_at: "2026-09-06T00:00:00Z" }),
    });
    await wrapper.find("input").setValue("wrong-pw");
    await entryButton(wrapper)!.trigger("click");
    await waitModal();

    await modalEl(wrapper, "restore-confirm")!.trigger("click");
    await flushPromises();
    expect(mockInvoke).toHaveBeenLastCalledWith("restore_backup", {
      backupPath: "/tmp/enc.db.zip",
      passphrase: "wrong-pw",
    });
    expect(wrapper.text()).toContain("口令错误或文件损坏，请重试");
    expect(modalEl(wrapper, "restore-confirm").exists()).toBe(true);
    expect(modalEl(wrapper, "restore-passphrase").exists()).toBe(true);
    expect(restartAppShortly).not.toHaveBeenCalled();

    failFirst = false;
    await typePassphrase(wrapper, "right-pw");
    await modalEl(wrapper, "restore-confirm").trigger("click");
    await flushPromises();
    expect(mockInvoke).toHaveBeenLastCalledWith("restore_backup", {
      backupPath: "/tmp/enc.db.zip",
      passphrase: "right-pw",
    });
    expect(restartAppShortly).toHaveBeenCalledTimes(1);
  });

  it("未手输口令时进入恢复入口：密文备份直接弹口令框（无上下文口令可试开）", async () => {
    const { wrapper } = await mountWithRestore("/tmp/enc.db.zip", {
      get_backup_meta: () => Promise.resolve({ kind: "manual", encrypted: true }),
    });
    await entryButton(wrapper)!.trigger("click");
    await waitModal();

    expect(modalEl(wrapper, "restore-passphrase").exists()).toBe(true);
    expect((modalEl(wrapper, "restore-confirm")!.element as HTMLButtonElement).disabled).toBe(true);
    expect(mockInvoke.mock.calls.some(([c]) => c === "restore_backup")).toBe(false);
  });
});
