import { describe, expect, it } from "bun:test";
import { extractScopeCliArgs, parseScopeCliArgs } from "./scope-cli-args.ts";

type TestEvent = "main-push" | "schedule" | "pull-request" | "local";

function strictEvent(raw: string): TestEvent {
  if (!["main-push", "schedule", "pull-request", "local"].includes(raw)) {
    throw new Error(`未知事件: ${raw}`);
  }
  return raw as TestEvent;
}

function githubEvent(raw: string): TestEvent {
  if (raw === "push" || raw === "main-push") return "main-push";
  if (raw === "schedule") return "schedule";
  if (raw === "pull_request" || raw === "pull-request") return "pull-request";
  return "local";
}

const strictOptions = {
  mapEvent: strictEvent,
  allowEmptyBase: false,
  forceFullFlags: ["--full", "--all"],
  supportPositionalPaths: true,
  usage: "strict.ts [--full] [--event <e>] [--base <ref>] [--paths <csv>] [路径...]",
};

const lenientOptions = {
  mapEvent: githubEvent,
  allowEmptyBase: true,
  forceFullFlags: ["--full", "--all"],
  supportPositionalPaths: false,
  usage: "lenient.ts clippy [--event <e>] [--base <ref>] [--paths <csv>]",
};

describe("parseScopeCliArgs 严格事件口径（backend-test-scope 侧）", () => {
  it("未登记事件名抛错而非静默回落 local", () => {
    expect(() => parseScopeCliArgs(["--event", "push"], strictOptions)).toThrow("未知事件: push");
    expect(() => parseScopeCliArgs(["--event=push"], strictOptions)).toThrow("未知事件: push");
  });

  it("--event 缺值抛「缺少事件参数」", () => {
    expect(() => parseScopeCliArgs(["--event"], strictOptions)).toThrow("--event 缺少事件参数");
    expect(() => parseScopeCliArgs(["--event", ""], strictOptions)).toThrow(
      "--event 缺少事件参数",
    );
  });

  it("--base 缺值抛错，--base= 空值同样抛错", () => {
    expect(() => parseScopeCliArgs(["--base"], strictOptions)).toThrow("--base 缺少基准参数");
    expect(() => parseScopeCliArgs(["--base="], strictOptions)).toThrow("--base 缺少基准参数");
  });

  it("--base=<ref> 与 --base <ref> 均可取值", () => {
    expect(parseScopeCliArgs(["--base=abc"], strictOptions).base).toBe("abc");
    expect(parseScopeCliArgs(["--base", "abc"], strictOptions).base).toBe("abc");
  });

  it("位置参数并入 --paths", () => {
    const parsed = parseScopeCliArgs(["--paths", "a.rs", "b.rs"], strictOptions);
    expect(parsed.paths).toEqual(["a.rs", "b.rs"]);
  });
});

describe("parseScopeCliArgs 宽容口径（affected-packages clippy 侧）", () => {
  it("GitHub 事件名经映射表归一，未知事件回落 local", () => {
    expect(parseScopeCliArgs(["--event", "push"], lenientOptions).event).toBe("main-push");
    expect(parseScopeCliArgs(["--event=pull_request"], lenientOptions).event).toBe("pull-request");
    expect(parseScopeCliArgs(["--event", "workflow_dispatch"], lenientOptions).event).toBe(
      "local",
    );
  });

  it("尾随 --base 无值与 --base= 空值均归 null（CI 空 base 表达式回归）", () => {
    expect(parseScopeCliArgs(["--event", "push", "--base"], lenientOptions).base).toBeNull();
    expect(parseScopeCliArgs(["--base="], lenientOptions).base).toBeNull();
    expect(parseScopeCliArgs(["--base", "abc123"], lenientOptions).base).toBe("abc123");
  });

  it("位置参数按未知参数拒绝", () => {
    expect(() => parseScopeCliArgs(["foo.rs"], lenientOptions)).toThrow("未知参数: foo.rs");
  });
});

describe("parseScopeCliArgs 共通语义", () => {
  it("--paths 缺值抛错，--paths= 空值归空清单", () => {
    expect(() => parseScopeCliArgs(["--paths"], lenientOptions)).toThrow("--paths 缺少路径参数");
    expect(parseScopeCliArgs(["--paths="], lenientOptions).paths).toEqual([]);
    expect(parseScopeCliArgs(["--paths=a.rs,b.rs"], lenientOptions).paths).toEqual([
      "a.rs",
      "b.rs",
    ]);
  });

  it("forceFullFlags 之外的全量标志按未知参数拒绝", () => {
    const allOnly = { ...lenientOptions, forceFullFlags: ["--all"] };
    expect(parseScopeCliArgs(["--all"], allOnly).forceFull).toBeTrue();
    expect(() => parseScopeCliArgs(["--full"], allOnly)).toThrow("未知参数: --full");
  });
});

describe("extractScopeCliArgs（test-exec 侧预抽取）", () => {
  it("抽走范围旗标并保序透传其余参数", () => {
    const extracted = extractScopeCliArgs(
      ["run", "--jobs", "4", "--event", "push", "--base", "", "--filter", "foo", "--all"],
      {
        mapEvent: githubEvent,
        allowEmptyBase: true,
        forceFullFlags: ["--all"],
        supportPositionalPaths: false,
        usage: "test-exec.ts [run]",
      },
    );
    expect(extracted.scope.event).toBe("main-push");
    expect(extracted.scope.base).toBeNull();
    expect(extracted.scope.forceFull).toBeTrue();
    expect(extracted.rest).toEqual(["run", "--jobs", "4", "--filter", "foo"]);
  });

  it("未知旗标不抛错，原样透传给主解析器处置", () => {
    const extracted = extractScopeCliArgs(["run", "--nope"], {
      mapEvent: githubEvent,
      allowEmptyBase: true,
      forceFullFlags: ["--all"],
      supportPositionalPaths: false,
      usage: "test-exec.ts [run]",
    });
    expect(extracted.rest).toEqual(["run", "--nope"]);
  });
});
