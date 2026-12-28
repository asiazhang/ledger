import { describe, expect, it } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanNshUiIsolation } from "./check-nsh-ui-isolation.ts";

function makeTempRepo(): string {
  return mkdtempSync(join(tmpdir(), "nsh-ui-isolation-"));
}

describe("check-nsh-ui-isolation", () => {
  it("accepts clean nsh-ui without network capability, tauri dep, or HTTP calls", () => {
    const root = makeTempRepo();
    try {
      mkdirSync(join(root, "apps/nsh-ui/ext/ledger-native"), { recursive: true });
      mkdirSync(join(root, "apps/nsh-ui/src"), { recursive: true });
      writeFileSync(join(root, "apps/nsh-ui/nsh.json"), JSON.stringify({ name: "Ledger" }));
      writeFileSync(
        join(root, "apps/nsh-ui/ext/ledger-native/Cargo.toml"),
        '[package]\nname = "ledger-native"\n[dependencies]\nnsh-core = "0.11.0"\n',
      );
      writeFileSync(join(root, "apps/nsh-ui/src/api.ts"), "export const ok = true;\n");
      expect(scanNshUiIsolation(root)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("flags network capability, loopback HTTP, api_server, fetch, and tauri dep", () => {
    const root = makeTempRepo();
    try {
      mkdirSync(join(root, "apps/nsh-ui/ext/ledger-native"), { recursive: true });
      writeFileSync(
        join(root, "apps/nsh-ui/nsh.json"),
        JSON.stringify({ capabilities: { network: ["127.0.0.1:9527"] } }),
      );
      writeFileSync(
        join(root, "apps/nsh-ui/ext/ledger-native/Cargo.toml"),
        '[dependencies]\ntauri = "2"\n',
      );
      writeFileSync(
        join(root, "apps/nsh-ui/App.tsx"),
        'const url = "http://127.0.0.1:9527/api/v1/accounts";\nvoid fetch(url);\nconst s = "api_server";\n',
      );
      const violations = scanNshUiIsolation(root);
      expect(violations.map((v) => v.rule)).toContain("no-network-capability");
      expect(violations.map((v) => v.rule)).toContain("no-loopback-config");
      expect(violations.map((v) => v.rule)).toContain("no-tauri-dep");
      expect(violations.filter((v) => v.rule === "no-internal-http").length).toBeGreaterThanOrEqual(
        3,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
