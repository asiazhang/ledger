import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { gateScript, runGateScript } from "./run-gate-script.test-helper.ts";

const script = gateScript("check-csp.ts");
const run = (args: string[] = []) => runGateScript(script, args);

const tempDirs: string[] = [];
afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

const PROD_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost https://ipc.localhost; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'none'";
const DEV_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ipc: http://ipc.localhost https://ipc.localhost ws://localhost:* http://localhost:* ws://127.0.0.1:* http://127.0.0.1:*; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src 'none'";

function validSecurity(): Record<string, unknown> {
  return { csp: PROD_POLICY, devCsp: DEV_POLICY };
}

function makeFixture(security: unknown, extra: Record<string, string | null> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), "check-csp-"));
  tempDirs.push(dir);
  const files: Record<string, string | null> = {
    "scripts/check-csp.ts": "守门本体（自证对象）",
    "scripts/check-csp.test.ts": "包装测试（自证对象）",
    "src-tauri/tauri.conf.json": JSON.stringify({ app: { security } }),
    ...extra,
  };
  for (const [name, content] of Object.entries(files)) {
    if (content === null) continue;
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), content);
  }
  return dir;
}

describe("check-csp（WebView 生产 CSP 限制性基线守门，issue #2294 / ADR-0147）", () => {
  it("默认扫描本仓（门槛路径）：生产策略限制性基线与 dev 分离成立全绿", () => {
    const r = run();
    expect(r.status).toBe(0);
    expect(r.output).toContain("WebView CSP 守门通过");
    expect(r.output).toContain("ADR-0147");
  });

  it("负向判据：删除生产策略（csp 改 null）即红并指向 ADR-0147", () => {
    const dir = makeFixture({ csp: null, devCsp: DEV_POLICY });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("生产 csp 为空");
    expect(r.output).toContain("ADR-0147");
  });

  it("脚本指令放宽内联即红：script-src 出现 'unsafe-inline' 偏离精确基线", () => {
    const dir = makeFixture({
      csp: PROD_POLICY.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
      devCsp: DEV_POLICY,
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("script-src");
  });

  it("'unsafe-eval' 出现在任一指令即红（闭集禁令）", () => {
    const dir = makeFixture({
      csp: PROD_POLICY.replace("script-src 'self'", "script-src 'self' 'unsafe-eval'"),
      devCsp: DEV_POLICY,
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("'unsafe-eval'");
  });

  it("style-src 缺 'unsafe-inline' 即红：Naive UI 运行时样式注入的登记放行不可静默收紧或放宽", () => {
    const dir = makeFixture({
      csp: PROD_POLICY.replace("style-src 'self' 'unsafe-inline'", "style-src 'self'"),
      devCsp: DEV_POLICY,
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("style-src");
  });

  it("connect-src 缺 ipc: 即红：IPC 方案源是 Tauri 桥的必备放行", () => {
    const dir = makeFixture({
      csp: PROD_POLICY.replace("connect-src 'self' ipc:", "connect-src 'self'"),
      devCsp: DEV_POLICY,
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("ipc:");
  });

  it("通配源即红：default-src 出现 * 使基线失效", () => {
    const dir = makeFixture({
      csp: PROD_POLICY.replace("default-src 'self'", "default-src 'self' *"),
      devCsp: DEV_POLICY,
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("通配");
  });

  it("未登记指令即红：策略闭集外新增 media-src 须先修订 ADR-0147 与守门", () => {
    const dir = makeFixture({
      csp: `${PROD_POLICY}; media-src 'self'`,
      devCsp: DEV_POLICY,
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("未登记指令");
  });

  it("devCsp 缺失即红：dev/prod 双键分离不可回退为单键", () => {
    const dir = makeFixture({ csp: PROD_POLICY });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("devCsp 缺失");
  });

  it("dev 策略漂移即红：dev 的 script-src 异于生产（dev 放宽不得超出登记范围）", () => {
    const dir = makeFixture({
      csp: PROD_POLICY,
      devCsp: DEV_POLICY.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'"),
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("漂移");
  });

  it("dev connect-src 放行远程源即红：仅许回环开发源", () => {
    const dir = makeFixture({
      csp: PROD_POLICY,
      devCsp: DEV_POLICY.replace("ws://127.0.0.1:*", "https://evil.example.com"),
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("evil.example.com");
  });

  it("重复指令即红：浏览器取首个重复指令、守门取末个，声明两次 script-src 不得绕过闭集", () => {
    const dir = makeFixture({
      csp: `script-src 'self' 'unsafe-eval'; ${PROD_POLICY}`,
      devCsp: DEV_POLICY,
    });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("重复声明");
  });

  it("自证守卫：包装测试缺失即红，不放任守门空转", () => {
    const dir = makeFixture(validSecurity(), { "scripts/check-csp.test.ts": null });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("守门本体漂移");
  });

  it("自证守卫：守门本体缺失即红，不放任守门空转", () => {
    const dir = makeFixture(validSecurity(), { "scripts/check-csp.ts": null });
    const r = run([dir]);
    expect(r.status).toBe(1);
    expect(r.output).toContain("守门本体漂移");
  });

  it("合法基线夹具全绿：与生产策略同文的夹具不误报", () => {
    const dir = makeFixture(validSecurity());
    const r = run([dir]);
    expect(r.status).toBe(0);
    expect(r.output).toContain("WebView CSP 守门通过");
  });
});
