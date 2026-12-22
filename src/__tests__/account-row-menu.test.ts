import { describe, expect, it } from "vitest";
import { NIcon } from "naive-ui";
import type { DropdownOption } from "naive-ui";
import type { VNode } from "vue";
import {
  ArchiveOutline,
  ArrowUndoOutline,
  CreateOutline,
  SwapHorizontalOutline,
  TrashOutline,
} from "@vicons/ionicons5";
import { applyLocale } from "@ledger/i18n";
import {
  buildAccountRowMenuOptions,
  buildArchivedAccountRowMenuOptions,
} from "@/accounts/account-row-menu";

function iconComponentOf(option: DropdownOption): unknown {
  const render = option.icon;
  if (!render) return undefined;
  const iconVNode = render() as VNode;
  expect(iconVNode.type).toBe(NIcon);
  const slot = iconVNode.children as { default: () => VNode };
  return slot.default().type;
}

describe("buildAccountRowMenuOptions（账户行菜单选项）", () => {
  it("菜单形状：查看流水 / 编辑 / 调整余额 / 归档 / 分隔线 / 删除（未归档账户行）", () => {
    const options = buildAccountRowMenuOptions();
    expect(options.map((o) => "key" in o && o.key)).toEqual([
      "view",
      "edit",
      "adjust-balance",
      "archive",
      "menu-divider",
      "delete",
    ]);
    const byKey = (key: string) => options.find((o) => "key" in o && o.key === key)!;
    expect(byKey("view").label).toBe("查看流水");
    expect(byKey("edit").label).toBe("编辑");
    expect(byKey("adjust-balance").label).toBe("调整余额");
    expect(byKey("archive").label).toBe("归档");
    expect(byKey("delete").label).toBe("删除");
  });

  it("图标：编辑 CreateOutline、调整余额 SwapHorizontalOutline（调整即与黑洞账户的转账）、归档 ArchiveOutline、删除 TrashOutline", () => {
    const options = buildAccountRowMenuOptions();
    const byKey = (key: string) => options.find((o) => "key" in o && o.key === key)!;
    expect(iconComponentOf(byKey("edit"))).toBe(CreateOutline);
    expect(iconComponentOf(byKey("adjust-balance"))).toBe(SwapHorizontalOutline);
    expect(iconComponentOf(byKey("archive"))).toBe(ArchiveOutline);
    expect(iconComponentOf(byKey("delete"))).toBe(TrashOutline);
    expect(byKey("menu-divider").icon).toBeUndefined();
  });

  it("删除项着主题 error 色：经 DropdownOption props 注入，其余项不着色", () => {
    const errorColor = "#d03050";
    const options = buildAccountRowMenuOptions({ errorColor });
    const byKey = (key: string) => options.find((o) => "key" in o && o.key === key)!;
    expect(byKey("delete").props).toMatchObject({
      style: {
        color: errorColor,
        "--n-prefix-color": errorColor,
        "--n-option-text-color-hover": errorColor,
        "--n-option-text-color-active": errorColor,
      },
    });
    expect(byKey("edit").props).toBeUndefined();
    expect(byKey("adjust-balance").props).toBeUndefined();
  });

  it("未传 errorColor 时删除项不注入 props", () => {
    const options = buildAccountRowMenuOptions();
    const del = options.find((o) => "key" in o && o.key === "delete")!;
    expect(del.props).toBeUndefined();
  });

  it("en-US 下菜单标签渲染英文文案，切回 zh-CN 恢复中文（issue #351）", async () => {
    try {
      await applyLocale("en-US");
      const options = buildAccountRowMenuOptions();
      const byKey = (key: string) => options.find((o) => "key" in o && o.key === key)!;
      expect(byKey("edit").label).toBe("Edit");
      expect(byKey("adjust-balance").label).toBe("Adjust Balance");
      expect(byKey("archive").label).toBe("Archive");
      expect(byKey("delete").label).toBe("Delete");
    } finally {
      await applyLocale("zh-CN");
    }
  });
});

describe("信用卡只读档案入口（#2548，ADR-0119 列表不扩列）", () => {
  it("未归档信用卡菜单首项为「查看档案」，其余顺序不变", () => {
    const options = buildAccountRowMenuOptions({ isCredit: true });
    expect(options.map((o) => "key" in o && o.key)).toEqual([
      "view",
      "view-profile",
      "edit",
      "adjust-balance",
      "archive",
      "menu-divider",
      "delete",
    ]);
    expect(options[1].label).toBe("查看档案");
  });

  it("已归档信用卡菜单：查看档案 / 恢复 / 分隔线 / 删除", () => {
    const options = buildArchivedAccountRowMenuOptions({ isCredit: true });
    expect(options.map((o) => "key" in o && o.key)).toEqual([
      "view",
      "view-profile",
      "restore",
      "menu-divider",
      "delete",
    ]);
  });

  it("en-US 下「查看档案」渲染英文文案", async () => {
    try {
      await applyLocale("en-US");
      expect(
        buildAccountRowMenuOptions({ isCredit: true }).find(
          (o) => "key" in o && o.key === "view-profile",
        )?.label,
      ).toBe("View profile");
    } finally {
      await applyLocale("zh-CN");
    }
  });
});

describe("快捷记账/还款菜单项（#2566）", () => {
  const keysOf = (options: DropdownOption[]) => options.map((o) => "key" in o && o.key);
  const byKey = (options: DropdownOption[], key: string) =>
    options.find((o) => "key" in o && o.key === key)!;

  it("普通在用账户（bank）：首项「记一笔」，其余顺序不变", () => {
    const options = buildAccountRowMenuOptions({ accountType: "bank" });
    expect(keysOf(options)).toEqual([
      "record",
      "view",
      "edit",
      "adjust-balance",
      "archive",
      "menu-divider",
      "delete",
    ]);
    expect(options[0].label).toBe("记一笔");
  });

  it("信用卡在用：首项「还款」为主项、「记一笔」次之，其后查看/查看档案不变", () => {
    const options = buildAccountRowMenuOptions({ accountType: "credit", isCredit: true });
    expect(keysOf(options)).toEqual([
      "repay",
      "record",
      "view",
      "view-profile",
      "edit",
      "adjust-balance",
      "archive",
      "menu-divider",
      "delete",
    ]);
    expect(byKey(options, "repay").label).toBe("还款");
    expect(byKey(options, "record").label).toBe("记一笔");
  });

  it("投资账户在用：无任何记账项（v1 不给记一笔）", () => {
    const options = buildAccountRowMenuOptions({ accountType: "investment" });
    expect(keysOf(options)).not.toContain("record");
    expect(keysOf(options)).not.toContain("repay");
  });

  it("已归档账户（普通/信用卡）：无任何记账项", () => {
    for (const opts of [{ accountType: "bank" }, { accountType: "credit", isCredit: true }]) {
      const options = buildArchivedAccountRowMenuOptions(opts);
      expect(keysOf(options)).not.toContain("record");
      expect(keysOf(options)).not.toContain("repay");
    }
  });

  it("未传 accountType：无记账项（缺省菜单形状不变）", () => {
    expect(keysOf(buildAccountRowMenuOptions())).toEqual([
      "view",
      "edit",
      "adjust-balance",
      "archive",
      "menu-divider",
      "delete",
    ]);
  });

  it("en-US 下「记一笔」「还款」渲染英文文案", async () => {
    try {
      await applyLocale("en-US");
      const options = buildAccountRowMenuOptions({ accountType: "credit", isCredit: true });
      expect(byKey(options, "record").label).toBe("New transaction");
      expect(byKey(options, "repay").label).toBe("Repay");
    } finally {
      await applyLocale("zh-CN");
    }
  });
});

describe("buildArchivedAccountRowMenuOptions（已归档账户行菜单选项）", () => {
  it("菜单形状：查看流水 / 恢复 / 分隔线 / 删除（编辑 / 调整余额仍须先恢复）", () => {
    const options = buildArchivedAccountRowMenuOptions();
    expect(options.map((o) => "key" in o && o.key)).toEqual([
      "view",
      "restore",
      "menu-divider",
      "delete",
    ]);
    expect(options[0].label).toBe("查看流水");
    expect(options[1].label).toBe("恢复");
    expect(options[3].label).toBe("删除");
  });

  it("投资账户：查看项文案为「查看投资明细」与普通账户「查看流水」分流（#2554/#2544）", () => {
    const byKey = (options: DropdownOption[], key: string) =>
      options.find((o) => "key" in o && o.key === key)!;
    expect(byKey(buildAccountRowMenuOptions({ accountType: "investment" }), "view").label).toBe(
      "查看投资明细",
    );
    expect(byKey(buildAccountRowMenuOptions({ accountType: "bank" }), "view").label).toBe(
      "查看流水",
    );
    expect(buildArchivedAccountRowMenuOptions({ accountType: "investment" })[0].label).toBe(
      "查看投资明细",
    );
  });

  it("图标：恢复 ArrowUndoOutline、删除 TrashOutline；仅删除项着主题 error 色", () => {
    const options = buildArchivedAccountRowMenuOptions({ errorColor: "#d03050" });
    expect(iconComponentOf(options[1])).toBe(ArrowUndoOutline);
    expect(options[1].props).toBeUndefined();
    expect(iconComponentOf(options[3])).toBe(TrashOutline);
    expect(options[3].props).toMatchObject({ style: { color: "#d03050" } });
  });

  it("en-US 下「恢复」渲染英文文案，切回 zh-CN 恢复中文", async () => {
    try {
      await applyLocale("en-US");
      expect(buildArchivedAccountRowMenuOptions()[0].label).toBe("View transactions");
      expect(buildArchivedAccountRowMenuOptions()[1].label).toBe("Restore");
      expect(buildArchivedAccountRowMenuOptions()[3].label).toBe("Delete");
    } finally {
      await applyLocale("zh-CN");
    }
  });
});
