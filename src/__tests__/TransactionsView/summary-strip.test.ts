import { afterEach, describe, expect, it } from "vitest";
import { nextTick } from "vue";
import { flushPromises } from "@vue/test-utils";
import { NSwitch } from "naive-ui";
import { applyLocale } from "@ledger/i18n";
import { AMOUNT_PRIVACY_MASK, amountPrivacyEnabled } from "@ledger/money";
import { wireInvokeSeam } from "@ledger/test-support/invoke-mock";
import { fireProp } from "@ledger/test-support/component-vm";
import {
  makeTxn,
  mountMobile,
  mountView,
  routeMock,
  setAccountDb,
  setTxnDb,
  SHELL_DEFAULTS,
  SHELL_OVERRIDES,
} from "./common";

afterEach(async () => {
  amountPrivacyEnabled.value = false;
  setAccountDb([
    {
      id: "acc-1",
      name: "现金",
      type: "cash",
      currency_code: "CNY",
      initial_balance_cents: 0,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "test",
      is_deleted: false,
      is_hidden: false,
      is_archived: false,
    },
    {
      id: "acc-2",
      name: "银行",
      type: "bank",
      currency_code: "CNY",
      initial_balance_cents: 0,
      created_at: "2026-01-01T00:00:00Z",
      updated_at: "2026-01-01T00:00:00Z",
      version: 1,
      device_id: "test",
      is_deleted: false,
      is_hidden: false,
      is_archived: false,
    },
  ]);
  await applyLocale("zh-CN");
});

describe("TransactionsView 收支汇总栏（issue #2497）", () => {
  it("按全量筛选结果展示总收入、净支出与净结余（不受分页限制，transfer 不计入净收支）", async () => {
    setTxnDb([
      ...Array.from({ length: 22 }, (_, i) =>
        makeTxn(i + 1, "acc-1", {
          kind: "expense",
          amount_cents: 1000,
          amount_native_cents: 1000,
          date: "2026-03-01",
        }),
      ),
      makeTxn(30, "acc-1", {
        kind: "income",
        amount_cents: 50000,
        amount_native_cents: 50000,
        date: "2026-03-02",
      }),
      makeTxn(31, "acc-1", {
        kind: "dividend",
        amount_cents: 5000,
        amount_native_cents: 5000,
        date: "2026-03-02",
      }),
      makeTxn(32, "acc-1", {
        kind: "refund",
        amount_cents: 2000,
        amount_native_cents: 2000,
        date: "2026-03-03",
      }),
      makeTxn(33, "acc-1", {
        kind: "transfer",
        to_account_id: "acc-2",
        amount_cents: 90000,
        amount_native_cents: 90000,
        date: "2026-03-03",
      }),
    ]);

    const wrapper = await mountView();
    const strip = wrapper.find('[data-testid="tx-summary-strip"]');
    expect(strip.exists()).toBe(true);
    expect(wrapper.find('[data-testid="tx-summary-income"]').text()).toContain("¥500");
    expect(wrapper.find('[data-testid="tx-summary-expense"]').text()).toContain("¥200");
    expect(wrapper.find('[data-testid="tx-summary-net"]').text()).toContain("¥300");
  });

  it("切换筛选条件与隐藏投资相关开关时实时更新汇总", async () => {
    setAccountDb([
      {
        id: "acc-1",
        name: "现金",
        type: "cash",
        currency_code: "CNY",
        initial_balance_cents: 0,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        version: 1,
        device_id: "test",
        is_deleted: false,
        is_hidden: false,
        is_archived: false,
      },
      {
        id: "acc-inv",
        name: "券商",
        type: "investment",
        currency_code: "CNY",
        initial_balance_cents: 0,
        created_at: "2026-01-01T00:00:00Z",
        updated_at: "2026-01-01T00:00:00Z",
        version: 1,
        device_id: "test",
        is_deleted: false,
        is_hidden: false,
        is_archived: false,
      },
    ]);
    setTxnDb([
      makeTxn(1, "acc-1", {
        kind: "income",
        amount_cents: 10000,
        amount_native_cents: 10000,
        date: "2026-03-01",
      }),
      makeTxn(2, "acc-1", {
        kind: "expense",
        amount_cents: 4000,
        amount_native_cents: 4000,
        date: "2026-03-02",
        merchant_id: "mch-1",
      }),
      makeTxn(3, "acc-inv", {
        kind: "income",
        amount_cents: 3000,
        amount_native_cents: 3000,
        date: "2026-03-03",
      }),
    ]);

    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="tx-summary-income"]').text()).toContain("¥130");
    expect(wrapper.find('[data-testid="tx-summary-expense"]').text()).toContain("¥40");
    expect(wrapper.find('[data-testid="tx-summary-net"]').text()).toContain("¥90");

    const hideSwitch = wrapper
      .findAllComponents(NSwitch)
      .find((sw) => sw.attributes("aria-label") === "隐藏投资相关流水");
    expect(hideSwitch).toBeDefined();
    await fireProp(hideSwitch!, "onUpdate:value", true);
    await flushPromises();

    expect(wrapper.find('[data-testid="tx-summary-income"]').text()).toContain("¥100");
    expect(wrapper.find('[data-testid="tx-summary-net"]').text()).toContain("¥60");

    routeMock.query = { merchant: "mch-1" };
    await nextTick();
    await flushPromises();

    expect(wrapper.find('[data-testid="tx-summary-income"]').text()).toContain("¥0");
    expect(wrapper.find('[data-testid="tx-summary-expense"]').text()).toContain("¥40");
    expect(wrapper.find('[data-testid="tx-summary-net"]').text()).toContain("-¥40");
  });

  it("开启金额隐私遮罩时汇总金额同步脱敏，切换英文时标签同步切换", async () => {
    setTxnDb([
      makeTxn(1, "acc-1", {
        kind: "income",
        amount_cents: 12000,
        amount_native_cents: 12000,
      }),
      makeTxn(2, "acc-1", {
        kind: "expense",
        amount_cents: 3000,
        amount_native_cents: 3000,
      }),
    ]);

    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="tx-summary-income"]').text()).toContain("总收入");
    expect(wrapper.find('[data-testid="tx-summary-expense"]').text()).toContain("净支出");
    expect(wrapper.find('[data-testid="tx-summary-net"]').text()).toContain("净结余");

    amountPrivacyEnabled.value = true;
    await nextTick();
    expect(wrapper.find('[data-testid="tx-summary-income"]').text()).toContain(AMOUNT_PRIVACY_MASK);
    expect(wrapper.find('[data-testid="tx-summary-expense"]').text()).toContain(
      AMOUNT_PRIVACY_MASK,
    );
    expect(wrapper.find('[data-testid="tx-summary-net"]').text()).toContain(AMOUNT_PRIVACY_MASK);

    amountPrivacyEnabled.value = false;
    await applyLocale("en-US");
    await nextTick();
    expect(wrapper.find('[data-testid="tx-summary-income"]').text()).toContain("Income");
    expect(wrapper.find('[data-testid="tx-summary-income"]').text()).toContain("¥120");
    expect(wrapper.find('[data-testid="tx-summary-expense"]').text()).toContain("Net expense");
    expect(wrapper.find('[data-testid="tx-summary-net"]').text()).toContain("Net");
  });

  it("移动档同样渲染收支汇总条", async () => {
    setTxnDb([
      makeTxn(1, "acc-1", {
        kind: "income",
        amount_cents: 8000,
        amount_native_cents: 8000,
      }),
    ]);
    const wrapper = await mountMobile();
    const strip = wrapper.find('[data-testid="tx-summary-strip"]');
    expect(strip.exists()).toBe(true);
    expect(strip.text()).toContain("¥80");
  });

  it("兼容旧响应缺省 summary 字段时不崩溃并隐藏汇总条", async () => {
    wireInvokeSeam({
      defaults: SHELL_DEFAULTS,
      overrides: {
        ...SHELL_OVERRIDES,
        list_transactions: () => Promise.resolve({ items: [], total: 0 }),
      },
      refreshReferenceStores: true,
    });
    const wrapper = await mountView();
    expect(wrapper.find('[data-testid="tx-summary-strip"]').exists()).toBe(false);
  });
});
