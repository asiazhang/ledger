import { describe, it, expect, vi, beforeEach } from "vitest";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { captureLastListener } from "@ledger/test-support/listen-mock";
import { API_SERVER_STATUS_EVENT, type ApiServerStatus } from "@ledger/types";
import { flushPromises, mount } from "@vue/test-utils";
import AiPromptView from "@/views/AiPromptView.vue";

const writeText = vi.fn().mockResolvedValue(undefined);

const SAMPLE_PROMPT = `# Ledger API 入口提示词

开源记账在本地 http://127.0.0.1:9527 提供 HTTP API，支持两种并列的会话形态：**AI 记账**与**数据迁移**。

1. 先 GET /api/v1/contract 发现全部端点。
2. 写交易前，先 GET /api/v1/import/knowledge 获取导入全流程约定。`;

const RUNNING_STATUS: ApiServerStatus = {
  address: "127.0.0.1:9527",
  state: "running",
  locked: false,
};

beforeEach(() => {
  wireInvokeSeam({
    overrides: {
      get_ai_prompt: SAMPLE_PROMPT,
      get_api_server_status: RUNNING_STATUS,
    },
  });
  Object.assign(navigator, { clipboard: { writeText } });
  writeText.mockClear();
});

describe("AiPromptView.vue", () => {
  it("加载并展示提示词全文", async () => {
    const wrapper = mount(AiPromptView);
    await flushPromises();
    const body = wrapper.find('[data-testid="prompt-body"]');
    expect(body.text()).toContain("# Ledger API 入口提示词");
    expect(body.text()).toContain("/api/v1/import/knowledge");
    expect(body.attributes("tabindex")).toBe("0");
    expect(body.attributes("aria-label")).toBeTruthy();
  });

  it("点击复制按钮调用剪贴板写入", async () => {
    const wrapper = mount(AiPromptView);
    await flushPromises();
    await wrapper.find('[data-testid="ai-prompt-copy"]').trigger("click");
    expect(writeText).toHaveBeenCalledWith(SAMPLE_PROMPT);
  });

  it("提示词为空时复制按钮禁用", async () => {
    wireInvokeSeam({
      defaults: { get_ai_prompt: "", get_api_server_status: RUNNING_STATUS },
    });
    const wrapper = mount(AiPromptView);
    await flushPromises();
    expect(wrapper.find('[data-testid="ai-prompt-copy"]').attributes("disabled")).toBeDefined();
  });

  it("页面说明包含「需保持开源记账运行」（显示名随 ADR-0076 更新）", async () => {
    const wrapper = mount(AiPromptView);
    await flushPromises();
    expect(wrapper.text()).toContain("需保持开源记账运行");
  });

  it("分步路径、幂等去重与连接失败归因在页面可见（#2310）", async () => {
    const wrapper = mount(AiPromptView);
    await flushPromises();
    expect(wrapper.text()).toContain("粘贴给本地编程助手");
    expect(wrapper.text()).toContain("回交易页核对");
    expect(wrapper.text()).toContain("不会重复记账");
    expect(wrapper.text()).toContain("应用未运行");
    expect(wrapper.text()).toContain("端口");
  });

  it("获取失败时展示独立错误态与重试，复制禁用理由可见", async () => {
    wireInvokeSeam({
      overrides: {
        get_ai_prompt: () => Promise.reject(new Error("boom")),
        get_api_server_status: RUNNING_STATUS,
      },
    });
    const wrapper = mount(AiPromptView);
    await flushPromises();
    expect(wrapper.text()).toContain("boom");
    expect(wrapper.find('[data-testid="ai-prompt-retry"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="prompt-body"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("提示词未加载，暂不可复制");
    expect(wrapper.find('[data-testid="ai-prompt-copy"]').attributes("disabled")).toBeDefined();
  });

  it("状态卡展示运行中与 127.0.0.1:9527", async () => {
    const wrapper = mount(AiPromptView);
    await flushPromises();
    expect(wrapper.find('[data-testid="api-server-address"]').text()).toBe("127.0.0.1:9527");
    expect(wrapper.find('[data-testid="api-server-status-badge"]').text()).toBe("运行中");
    expect(wrapper.find('[data-testid="api-server-failed-alert"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="api-server-locked-alert"]').exists()).toBe(false);
  });

  it("绑定失败时展示原因、不误导重启，并可复制诊断信息", async () => {
    const failedStatus: ApiServerStatus = {
      address: "127.0.0.1:9527",
      state: "failed",
      reason: "Address already in use (os error 98)",
      locked: false,
    };
    wireInvokeSeam({
      overrides: {
        get_ai_prompt: SAMPLE_PROMPT,
        get_api_server_status: failedStatus,
      },
    });
    const wrapper = mount(AiPromptView);
    await flushPromises();
    expect(wrapper.find('[data-testid="api-server-status-badge"]').text()).toBe("绑定失败");
    expect(wrapper.find('[data-testid="api-server-failed-alert"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="api-server-locked-alert"]').exists()).toBe(false);
    expect(wrapper.find('[data-testid="api-server-failure-reason"]').text()).toContain(
      "Address already in use (os error 98)",
    );
    expect(wrapper.text()).toContain("请勿仅重启应用");
    await wrapper.find('[data-testid="copy-api-diagnostics"]').trigger("click");
    expect(writeText).toHaveBeenCalledTimes(1);
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toContain("127.0.0.1:9527");
    expect(copied).toContain("绑定失败");
    expect(copied).toContain("Address already in use (os error 98)");
  });

  it("锁定中状态与绑定失败区分呈现", async () => {
    const lockedStatus: ApiServerStatus = {
      address: "127.0.0.1:9527",
      state: "running",
      locked: true,
    };
    wireInvokeSeam({
      overrides: {
        get_ai_prompt: SAMPLE_PROMPT,
        get_api_server_status: lockedStatus,
      },
    });
    const wrapper = mount(AiPromptView);
    await flushPromises();
    expect(wrapper.find('[data-testid="api-server-status-badge"]').text()).toBe("锁定中");
    expect(wrapper.find('[data-testid="api-server-locked-alert"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="api-server-failed-alert"]').exists()).toBe(false);
    expect(wrapper.text()).toContain("非端口绑定失败");
  });

  it("同时处于绑定失败和锁定时优先显示绑定失败", async () => {
    const bothStatus: ApiServerStatus = {
      address: "127.0.0.1:9527",
      state: "failed",
      reason: "Permission denied",
      locked: true,
    };
    wireInvokeSeam({
      overrides: {
        get_ai_prompt: SAMPLE_PROMPT,
        get_api_server_status: bothStatus,
      },
    });
    const wrapper = mount(AiPromptView);
    await flushPromises();
    expect(wrapper.find('[data-testid="api-server-status-badge"]').text()).toBe("绑定失败");
    expect(wrapper.find('[data-testid="api-server-failed-alert"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="api-server-locked-alert"]').exists()).toBe(false);
  });

  it("监听状态事件后实时更新，且过期的 starting 查询不覆盖失败态", async () => {
    const getListener = captureLastListener();
    let resolveInitial!: (value: ApiServerStatus) => void;
    wireInvokeSeam({
      overrides: {
        get_ai_prompt: SAMPLE_PROMPT,
        get_api_server_status: () =>
          new Promise<ApiServerStatus>((resolve) => {
            resolveInitial = resolve;
          }),
      },
    });
    const wrapper = mount(AiPromptView);
    await flushPromises();
    expect(wrapper.find('[data-testid="api-server-status-badge"]').text()).toBe("启动中");

    const listener = getListener();
    expect(listener).not.toBeNull();
    listener!({
      event: API_SERVER_STATUS_EVENT,
      payload: {
        address: "127.0.0.1:9527",
        state: "failed",
        reason: "port busy",
        locked: false,
      } satisfies ApiServerStatus,
    });
    await flushPromises();
    expect(wrapper.find('[data-testid="api-server-status-badge"]').text()).toBe("绑定失败");

    resolveInitial({ address: "127.0.0.1:9527", state: "starting", locked: false });
    await flushPromises();
    expect(wrapper.find('[data-testid="api-server-status-badge"]').text()).toBe("绑定失败");
    expect(wrapper.find('[data-testid="api-server-failure-reason"]').text()).toContain("port busy");
  });

  it("查询状态 IPC 失败时显示重试按钮", async () => {
    wireInvokeSeam({
      overrides: {
        get_ai_prompt: SAMPLE_PROMPT,
        get_api_server_status: () => Promise.reject(new Error("status boom")),
      },
    });
    const wrapper = mount(AiPromptView);
    await flushPromises();
    expect(wrapper.text()).toContain("status boom");
    expect(wrapper.find('[data-testid="api-status-retry"]').exists()).toBe(true);
  });
});
