import { describe, it, expect, vi, beforeEach } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { NInput } from "naive-ui";
import AppModal from "@ledger/ui-kit/AppModal.vue";
import RestoreConfirmModal from "@/backup/RestoreConfirmModal.vue";
import type { RestoreIntent } from "@/backup/useBackup";

const onConfirm = vi.fn<(passphrase: string) => Promise<void>>();

beforeEach(() => {
  onConfirm.mockReset();
  onConfirm.mockResolvedValue(undefined);
});

const sameModePlaintext: RestoreIntent = {
  path: "/Users/me/backups/plain.db.zip",
  backupEncrypted: false,
  currentEncrypted: false,
};
const crossToPlaintext: RestoreIntent = {
  path: "/Users/me/backups/plain.db.zip",
  backupEncrypted: false,
  currentEncrypted: true,
};
const crossToEncrypted: RestoreIntent = {
  path: "/Users/me/backups/enc.db.zip",
  backupEncrypted: true,
  currentEncrypted: false,
};
const crossToEncryptedWithContext: RestoreIntent = {
  ...crossToEncrypted,
  contextPassphrase: "context-pw",
};

function mountModal(intent: RestoreIntent | null, seq = 1) {
  return mount(RestoreConfirmModal, {
    props: { intent, seq, onConfirm },
    global: { components: { AppModal } },
  });
}

function bodyQuery(selector: string): HTMLElement | null {
  return document.body.querySelector(selector);
}

function confirmButton(): HTMLButtonElement {
  return bodyQuery('[data-testid="restore-confirm"]') as HTMLButtonElement;
}

async function setPassphrase(wrapper: ReturnType<typeof mount>, value: string) {
  const input = wrapper.findComponent(NInput);
  input.vm.$emit("update:value", value);
  await flushPromises();
}

describe("RestoreConfirmModal（恢复确认弹窗，issue #572）", () => {
  it("同模式（明文→明文）：不显示跨模式警告，无需口令即可确认", async () => {
    mountModal(sameModePlaintext);
    await flushPromises();

    const body = document.body;
    expect(body.textContent).toContain("恢复将替换当前全部数据");
    expect(body.textContent).not.toContain("加密模式不一致");
    expect(needsPassphraseInput()).toBe(false);
    expect(confirmButton().disabled).toBe(false);

    confirmButton().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(onConfirm).toHaveBeenCalledWith("");
  });

  it("跨模式（明文备份 → 加密库）：显著警告恢复后变为未加密", async () => {
    const wrapper = mountModal(crossToPlaintext);
    await flushPromises();

    expect(document.body.textContent).toContain("加密模式不一致");
    expect(document.body.textContent).toContain(
      "恢复这份明文备份后，数据将变为未加密，应用重启后以明文库启动",
    );
    expect(needsPassphraseInput()).toBe(false);
    void wrapper;
  });

  it("跨模式（密文备份 → 明文库）：显著警告恢复后变为加密，且需输入主口令", async () => {
    const wrapper = mountModal(crossToEncrypted);
    await flushPromises();

    expect(document.body.textContent).toContain("加密模式不一致");
    expect(document.body.textContent).toContain(
      "恢复后此库将变为加密库，应用重启后需凭该备份的主口令解锁",
    );
    expect(needsPassphraseInput()).toBe(true);
    expect(confirmButton().disabled).toBe(true);

    await setPassphrase(wrapper, "pw");
    expect(confirmButton().disabled).toBe(false);

    confirmButton().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(onConfirm).toHaveBeenCalledWith("pw");
  });

  it("备份预览：展示时间/schema/设备/版本/大小，与本机期望一致时可确认", async () => {
    mountModal({
      ...sameModePlaintext,
      backupCreatedAt: "2026-01-15T08:30:00Z",
      backupSchemaVersion: 36,
      expectedSchemaVersion: 36,
      backupDeviceId: "dev-phone",
      backupAppVersion: "1.2.3",
      backupSizeBytes: 2048,
    });
    await flushPromises();
    const body = document.body;
    expect(body.textContent).toContain("2026-01-15");
    expect(body.textContent).toContain("v36");
    expect(body.textContent).toContain("dev-phone");
    expect(body.textContent).toContain("1.2.3");
    expect(body.textContent).toContain("2.0 KB");
    expect(body.textContent).not.toContain("无法恢复");
    expect(confirmButton().disabled).toBe(false);
  });

  it("备份预览不兼容：schema 高于本机时显著提示且禁用确认", async () => {
    mountModal({
      ...sameModePlaintext,
      backupSchemaVersion: 99,
      expectedSchemaVersion: 36,
    });
    await flushPromises();
    expect(document.body.textContent).toContain("无法恢复");
    expect(confirmButton().disabled).toBe(true);
  });

  it("备份预览降级：旧备份缺元信息时提示未知，不崩溃且可确认", async () => {
    mountModal(sameModePlaintext);
    await flushPromises();
    expect(document.body.textContent).toContain("旧备份缺少元信息");
    expect(confirmButton().disabled).toBe(false);
  });

  it("确认失败：错误留在弹窗内可就地重试（口令错误不关弹窗）", async () => {
    onConfirm.mockRejectedValueOnce({
      kind: "Coded",
      code: "encryption.passphrase-incorrect",
      message: "口令错误或文件损坏，请重试",
    });
    const wrapper = mountModal(crossToEncrypted);
    await flushPromises();
    await setPassphrase(wrapper, "wrong");

    confirmButton().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flushPromises();

    expect(document.body.textContent).toContain("口令错误或文件损坏，请重试");
    expect(confirmButton()).not.toBeNull();
  });

  it("确认失败且错误为需口令（后端探测实库为密文）：显出口令输入可就地补救", async () => {
    onConfirm.mockRejectedValueOnce({
      kind: "Coded",
      code: "backup.passphrase-required",
      message: "该备份为密文备份，需要备份所在库的主口令才能恢复",
    });
    const wrapper = mountModal(sameModePlaintext);
    await flushPromises();
    expect(needsPassphraseInput()).toBe(false);

    confirmButton().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flushPromises();

    expect(needsPassphraseInput()).toBe(true);
    expect(document.body.textContent).toContain("该备份为密文备份");
    expect(confirmButton().disabled).toBe(true);
    void wrapper;
  });

  it("重开（seq 递增）：口令与错误重置，迟到的旧错误不残留", async () => {
    onConfirm.mockRejectedValueOnce(new Error("旧错误"));
    const wrapper = mountModal(crossToEncrypted, 1);
    await flushPromises();
    await setPassphrase(wrapper, "pw");

    confirmButton().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(document.body.textContent).toContain("旧错误");

    await wrapper.setProps({ intent: { ...crossToEncrypted }, seq: 2 });
    await flushPromises();

    expect(document.body.textContent).not.toContain("旧错误");
    expect(confirmButton().disabled).toBe(true);
  });

  it("取消或关闭：emit close（关闭归父层意图编排）", async () => {
    const wrapper = mountModal(crossToEncrypted, 1);
    await flushPromises();

    const cancel = bodyQuery('[data-testid="restore-cancel"]')!;
    cancel.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flushPromises();

    expect(wrapper.emitted("close")).toHaveLength(1);
  });

  it("密文备份携带上下文口令：不显出口令框，确认先自动试开上下文口令", async () => {
    const wrapper = mountModal(crossToEncryptedWithContext);
    await flushPromises();

    expect(needsPassphraseInput()).toBe(false);
    expect(confirmButton().disabled).toBe(false);

    confirmButton().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(onConfirm).toHaveBeenCalledWith("context-pw");
    void wrapper;
  });

  it("上下文口令试开失败：显出口令框可重输，弹窗不关；重输后用输入值重试", async () => {
    onConfirm
      .mockRejectedValueOnce({
        kind: "Coded",
        code: "encryption.passphrase-incorrect",
        message: "口令错误或文件损坏，请重试",
      })
      .mockResolvedValueOnce(undefined);
    const wrapper = mountModal(crossToEncryptedWithContext);
    await flushPromises();

    confirmButton().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flushPromises();

    expect(document.body.textContent).toContain("口令错误或文件损坏，请重试");
    expect(needsPassphraseInput()).toBe(true);
    expect(confirmButton()).not.toBeNull();

    await setPassphrase(wrapper, "right-pw");
    confirmButton().dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    await flushPromises();
    expect(onConfirm).toHaveBeenCalledTimes(2);
    expect(onConfirm).toHaveBeenLastCalledWith("right-pw");
  });

  it("无上下文口令的密文备份（明文损坏场景）：直接弹口令框，行为与 #572 一致", async () => {
    const wrapper = mountModal(crossToEncrypted);
    await flushPromises();

    expect(needsPassphraseInput()).toBe(true);
    expect(confirmButton().disabled).toBe(true);
    void wrapper;
  });
});

function needsPassphraseInput(): boolean {
  return bodyQuery('[data-testid="restore-passphrase"]') !== null;
}

describe("RestoreConfirmModal 弹窗排版统一（issue #640 / spec #630）", () => {
  function expectModalCard(width: string) {
    const cards = [...document.querySelectorAll<HTMLElement>(".n-card")];
    expect(cards, "当前应恰有一个弹窗卡片").toHaveLength(1);
    expect(cards[0].style.width).toBe(width);
    expect(cards[0].classList.contains("n-card--bordered")).toBe(false);
  }

  it("弹窗卡片宽度归 md 档（480px）且默认无边框", async () => {
    mountModal(sameModePlaintext);
    await flushPromises();
    expectModalCard("480px");
  });
});
