import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NSH_UI_SRC_DIRS } from "./check-frontend-structure.ts";

export interface FixtureRepoOptions {
  omitNshUiSrcDirs?: readonly string[];
}

const tempDirs: string[] = [];

export function fixtureRepo(opts: FixtureRepoOptions = {}): string[] {
  const root = mkdtempSync(join(tmpdir(), "check-frontend-structure-fixture-"));
  tempDirs.push(root);
  for (const dir of NSH_UI_SRC_DIRS) {
    if (opts.omitNshUiSrcDirs?.includes(dir)) continue;
    mkdirSync(join(root, ...dir.split("/")), { recursive: true });
  }
  return [root];
}

export function cleanupFixtureRepos(): void {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
  tempDirs.length = 0;
}
