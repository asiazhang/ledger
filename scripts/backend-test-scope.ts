#!/usr/bin/env bun

import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadCargoPackages, type CargoPackageInfo } from "./affected-packages.ts";
import { collectChangedPaths } from "./change-scope.ts";
import { parseScopeCliArgs } from "./scope-cli-args.ts";

export type BackendTestScopeMode = "scoped" | "full";

export type BackendTestScopeFullReasonCode =
  | "forced-full"
  | "shared-base"
  | "unregistered-path"
  | "full-only-path"
  | "multi-domain-threshold";

export type BackendTestScopeEvent = "main-push" | "schedule" | "pull-request" | "local";

export interface BackendTestScopePlan {
  readonly mode: BackendTestScopeMode;
  readonly fullReasonCode: BackendTestScopeFullReasonCode | null;
  readonly fullReason: string | null;
  readonly changedPaths: readonly string[];
  readonly domains: readonly string[];
  readonly crates: readonly string[];
  readonly extCrates: readonly string[];
  readonly dependentCrates: readonly string[];
  readonly integrationTargets: readonly string[];
  readonly features: readonly string[];
  readonly e2eFeaturesEnvValue: string;
}

export interface ExtCrateTestScope {
  readonly crate: string;
  readonly dir: string;
}

export interface BackendTestScopeOptions {
  readonly forceFull?: boolean;
  readonly event?: BackendTestScopeEvent;
  readonly packages?: readonly CargoPackageInfo[] | null;
}

export interface DomainTestScope {
  readonly domain: string;
  readonly crate: string;
  readonly features: readonly string[];
  readonly integrationTargets: readonly string[];
}

export interface DiscoveredWorkspaceCrate {
  readonly name: string;
  readonly manifestDir: string;
}

export const BACKEND_TEST_SCOPE_E2E_ENV_VAR = "LEDGER_E2E_FEATURES";

export const MULTI_DOMAIN_THRESHOLD = 3;

export const FULL_EVENTS: readonly BackendTestScopeEvent[] = ["main-push", "schedule"];

export const DOMAIN_TEST_SCOPES: readonly DomainTestScope[] = [
  {
    domain: "accounts",
    crate: "ledger-accounts",
    features: ["accounts", "books"],
    integrationTargets: ["api_server"],
  },
  {
    domain: "backup",
    crate: "ledger-backup",
    features: ["backup"],
    integrationTargets: [],
  },
  {
    domain: "budget",
    crate: "ledger-budget",
    features: ["budget"],
    integrationTargets: ["api_server"],
  },
  {
    domain: "categories",
    crate: "ledger-categories",
    features: ["reports_category"],
    integrationTargets: ["api_server"],
  },
  {
    domain: "currencies",
    crate: "ledger-currencies",
    features: [],
    integrationTargets: ["api_server"],
  },
  {
    domain: "dashboard",
    crate: "ledger-dashboard",
    features: ["dashboard", "financial_freedom"],
    integrationTargets: [],
  },
  {
    domain: "investment",
    crate: "ledger-investment",
    features: ["instruments", "investment_ledger_tab", "manual_quote"],
    integrationTargets: [
      "api_server",
      "daily_price_sync",
      "investment_ledger_tab",
      "investment_overview",
      "realized_pnl_summary",
    ],
  },
  {
    domain: "item",
    crate: "ledger-item",
    features: ["items_cost", "items_create", "items_dispose", "items_provenance", "items_update"],
    integrationTargets: ["api_server"],
  },
  {
    domain: "loan",
    crate: "ledger-loan",
    features: ["loans"],
    integrationTargets: [],
  },
  {
    domain: "market-sync",
    crate: "ledger-market-sync",
    features: ["manual_quote"],
    integrationTargets: [
      "daily_fx_sync",
      "daily_price_sync",
      "history_backfill",
      "sync_trigger_poll",
    ],
  },
  {
    domain: "merchants",
    crate: "ledger-merchants",
    features: ["merchants"],
    integrationTargets: ["api_server"],
  },
  {
    domain: "pension",
    crate: "ledger-pension",
    features: ["pension"],
    integrationTargets: ["api_server"],
  },
  {
    domain: "physical-asset",
    crate: "ledger-physical-asset",
    features: ["physical_asset_disposal", "physical_asset_updates", "physical_assets"],
    integrationTargets: ["api_server"],
  },
  {
    domain: "policy",
    crate: "ledger-policy",
    features: ["insurers", "policies", "policy_agreement", "policy_stats"],
    integrationTargets: ["api_server"],
  },
  {
    domain: "reports",
    crate: "ledger-reports",
    features: ["reports", "reports_category", "reports_date_range", "reports_period"],
    integrationTargets: ["realized_pnl_summary"],
  },
  {
    domain: "savings-goal",
    crate: "ledger-savings-goal",
    features: ["savings_goal"],
    integrationTargets: ["api_server"],
  },
  {
    domain: "scheduled",
    crate: "ledger-scheduled",
    features: ["scheduled"],
    integrationTargets: ["sync_trigger_poll"],
  },
  {
    domain: "sync-engine",
    crate: "ledger-sync-engine",
    features: ["sync"],
    integrationTargets: ["session_envelope_resume", "sync_trigger_poll"],
  },
  {
    domain: "transaction",
    crate: "ledger-transaction",
    features: [
      "transactions_convert",
      "transactions_edit",
      "transactions_funding",
      "transactions_policy",
      "transactions_query",
      "transactions_source",
      "transactions_write",
    ],
    integrationTargets: ["api_server"],
  },
];

export const EXT_CRATE_TEST_SCOPES: readonly ExtCrateTestScope[] = [
  {
    crate: "ledger-native",
    dir: "ext/ledger-native",
  },
];

export const SHARED_BASE_CRATE_DIRS: Readonly<Record<string, string>> = {
  infra: "ledger-infra",
  "sync-protocol": "ledger-sync-protocol",
};

export const SHARED_BASE_CRATE_NAMES: readonly string[] = ["ledger-infra", "ledger-sync-protocol"];

export const FULL_ONLY_CRATE_DIRS: Readonly<Record<string, string>> = {
  "app-core": "ledger-app-core",
  "integration-tests": "ledger-integration-tests",
  "ledger-perf": "ledger-perf",
  "test-support": "ledger-test-support",
  "integration-test-support": "ledger-integration-test-support",
};

export const FULL_ONLY_CRATE_NAMES: readonly string[] = [
  "ledger-infra",
  "ledger-sync-protocol",
  "ledger-app-core",
  "ledger-integration-tests",
  "ledger-perf",
  "ledger-test-support",
  "ledger-integration-test-support",
];

export const FULL_ONLY_INTEGRATION_TARGET_NAMES: readonly string[] = [
  "boot_normalization",
  "blocking_client_guard",
  "db_facade_wiring",
  "db_slot_guard",
  "readonly_connection",
  "real_bucket_acceptance",
];

export const FULL_ONLY_E2E_FEATURE_STEMS: readonly string[] = [
  "data_location",
  "encryption",
  "log_level",
  "migration",
  "search",
  "startup_failure",
];

const ROOT_CARGO_PACKAGE_DIR = "backend/crates/integration-tests";

function normalizePath(path: string): string {
  return path.replace(/^\.\//, "").replace(/\\/g, "/");
}

function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort();
}

export function registeredCrateNames(): string[] {
  return sortedUnique([
    ...DOMAIN_TEST_SCOPES.map((scope) => scope.crate),
    ...FULL_ONLY_CRATE_NAMES,
  ]);
}

export function registeredExtCrateNames(): string[] {
  return sortedUnique(EXT_CRATE_TEST_SCOPES.map((scope) => scope.crate));
}

export function registeredIntegrationTestTargets(): string[] {
  const targets = DOMAIN_TEST_SCOPES.flatMap((scope) => scope.integrationTargets);
  const hasFeatures = DOMAIN_TEST_SCOPES.some((scope) => scope.features.length > 0);
  return sortedUnique([
    ...targets,
    ...(hasFeatures ? ["e2e"] : []),
    ...FULL_ONLY_INTEGRATION_TARGET_NAMES,
  ]);
}

export function registeredE2eFeatureStems(): string[] {
  return sortedUnique([
    ...DOMAIN_TEST_SCOPES.flatMap((scope) => scope.features),
    ...FULL_ONLY_E2E_FEATURE_STEMS,
  ]);
}

export function discoverWorkspaceCrates(rootDir: string): DiscoveredWorkspaceCrate[] {
  const packages = loadCargoPackages(rootDir);
  if (packages === null) return [];
  return packages.map((pkg) => ({ name: pkg.name, manifestDir: pkg.manifestDir }));
}

interface CargoMetadataTargetInfo {
  readonly name?: string;
  readonly kind?: readonly string[];
}

interface CargoMetadataPackageInfo {
  readonly id?: string;
  readonly name?: string;
  readonly manifest_path?: string;
  readonly targets?: readonly CargoMetadataTargetInfo[];
}

export function discoverIntegrationTestTargets(rootDir: string): string[] {
  const result = spawnSync(
    "cargo",
    [
      "metadata",
      "--format-version",
      "1",
      "--no-deps",
      "--manifest-path",
      join(rootDir, "backend", "Cargo.toml"),
    ],
    { cwd: rootDir, encoding: "utf8" },
  );
  if (result.status !== 0 || result.stdout === undefined) return [];
  try {
    const metadata = JSON.parse(result.stdout) as {
      packages?: CargoMetadataPackageInfo[];
      workspace_members?: string[];
    };
    const memberIds = new Set(metadata.workspace_members ?? []);
    const targets: string[] = [];
    for (const pkg of metadata.packages ?? []) {
      if (memberIds.size > 0 && pkg.id !== undefined && !memberIds.has(pkg.id)) continue;
      if (pkg.manifest_path === undefined) continue;
      const manifestDir = relative(rootDir, dirname(pkg.manifest_path)).replace(/\\/g, "/");
      if (manifestDir !== ROOT_CARGO_PACKAGE_DIR) continue;
      for (const target of pkg.targets ?? []) {
        if (target.name !== undefined && (target.kind ?? []).includes("test")) {
          targets.push(target.name);
        }
      }
    }
    return sortedUnique(targets);
  } catch {
    return [];
  }
}

export function discoverE2eFeatureStems(rootDir: string): string[] {
  let entries: string[];
  try {
    entries = readdirSync(join(rootDir, "backend", "tests", "e2e", "features"));
  } catch {
    return [];
  }
  return sortedUnique(
    entries
      .filter((entry) => entry.endsWith(".feature"))
      .map((entry) => entry.replace(/\.feature$/, "")),
  );
}

function domainsByFeatureStem(stem: string): string[] {
  return DOMAIN_TEST_SCOPES.filter((scope) => scope.features.includes(stem)).map(
    (scope) => scope.domain,
  );
}

function domainsByIntegrationTarget(target: string): string[] {
  return DOMAIN_TEST_SCOPES.filter((scope) => scope.integrationTargets.includes(target)).map(
    (scope) => scope.domain,
  );
}

function fullPlan(
  changedPaths: readonly string[],
  fullReasonCode: BackendTestScopeFullReasonCode,
  fullReason: string,
): BackendTestScopePlan {
  return {
    mode: "full",
    fullReasonCode,
    fullReason,
    changedPaths: [...changedPaths],
    domains: [],
    crates: [],
    extCrates: registeredExtCrateNames(),
    dependentCrates: [],
    integrationTargets: [],
    features: [],
    e2eFeaturesEnvValue: "",
  };
}

function directDependentCrates(
  seedCrates: readonly string[],
  packages: readonly CargoPackageInfo[] | null | undefined,
): string[] {
  if (packages === undefined || packages === null) return [];
  const seeds = new Set(seedCrates);
  const excluded = new Set<string>([...FULL_ONLY_CRATE_NAMES, ...SHARED_BASE_CRATE_NAMES]);
  const dependents = new Set<string>();
  for (const pkg of packages) {
    if (seeds.has(pkg.name) || excluded.has(pkg.name)) continue;
    if (pkg.dependencies.some((dependency) => seeds.has(dependency))) {
      dependents.add(pkg.name);
    }
  }
  return sortedUnique(dependents);
}

type PathClassification =
  | { readonly kind: "domains"; readonly domains: readonly string[] }
  | { readonly kind: "ext"; readonly crate: string }
  | { readonly kind: "ignored" }
  | {
      readonly kind: "full";
      readonly fullReasonCode: BackendTestScopeFullReasonCode;
    };

function classifyE2eStepsPath(path: string): PathClassification {
  const remainder = path.slice("backend/tests/e2e/".length);
  const fileName = remainder.split("/").pop() ?? "";
  const stem = fileName.replace(/_steps\.rs$/, "").replace(/\.rs$/, "");
  const featureDomains = domainsByFeatureStem(stem);
  if (featureDomains.length > 0) return { kind: "domains", domains: featureDomains };
  if (FULL_ONLY_E2E_FEATURE_STEMS.includes(stem)) {
    return { kind: "full", fullReasonCode: "full-only-path" };
  }
  return { kind: "full", fullReasonCode: "shared-base" };
}

function classifyTestPath(path: string): PathClassification {
  if (path.startsWith("backend/tests/e2e/features/")) {
    const fileName = path.split("/").pop() ?? "";
    const stem = fileName.replace(/\.feature$/, "");
    const featureDomains = domainsByFeatureStem(stem);
    if (featureDomains.length > 0) return { kind: "domains", domains: featureDomains };
    if (FULL_ONLY_E2E_FEATURE_STEMS.includes(stem)) {
      return { kind: "full", fullReasonCode: "full-only-path" };
    }
    return { kind: "full", fullReasonCode: "unregistered-path" };
  }
  if (path.startsWith("backend/tests/e2e/")) return classifyE2eStepsPath(path);
  const remainder = path.slice("backend/tests/".length);
  const segments = remainder.split("/");
  const firstSegment = segments[0] ?? "";
  const target = firstSegment.replace(/\.rs$/, "");
  if (target === "e2e") return { kind: "full", fullReasonCode: "shared-base" };
  if (FULL_ONLY_INTEGRATION_TARGET_NAMES.includes(target)) {
    return { kind: "full", fullReasonCode: "full-only-path" };
  }
  if (segments.length > 1) {
    const fileStem = (segments[segments.length - 1] ?? "").replace(/\.rs$/, "");
    if (DOMAIN_TEST_SCOPES.some((scope) => scope.domain === fileStem)) {
      return { kind: "domains", domains: [fileStem] };
    }
    const featureDomains = domainsByFeatureStem(fileStem);
    if (featureDomains.length > 0) return { kind: "domains", domains: featureDomains };
  }
  const targetDomains = domainsByIntegrationTarget(target);
  if (targetDomains.length === 0) return { kind: "full", fullReasonCode: "unregistered-path" };
  return { kind: "domains", domains: targetDomains };
}

function classifyPath(rawPath: string): PathClassification {
  const path = normalizePath(rawPath);
  for (const scope of EXT_CRATE_TEST_SCOPES) {
    if (path === scope.dir || path.startsWith(`${scope.dir}/`)) {
      return { kind: "ext", crate: scope.crate };
    }
  }
  if (path === "Cargo.toml" || path === "Cargo.lock") {
    return { kind: "full", fullReasonCode: "shared-base" };
  }
  if (
    path.startsWith("backend/") &&
    (path.endsWith("/Cargo.toml") || path.endsWith("/Cargo.lock"))
  ) {
    return { kind: "full", fullReasonCode: "shared-base" };
  }
  if (!path.startsWith("backend/")) return { kind: "ignored" };
  if (path.startsWith("backend/crates/")) {
    const segments = path.slice("backend/crates/".length).split("/");
    const crateDir = segments[0] ?? "";
    if (crateDir in SHARED_BASE_CRATE_DIRS) {
      return { kind: "full", fullReasonCode: "shared-base" };
    }
    if (crateDir in FULL_ONLY_CRATE_DIRS) {
      return { kind: "full", fullReasonCode: "full-only-path" };
    }
    if (DOMAIN_TEST_SCOPES.some((scope) => scope.domain === crateDir)) {
      return { kind: "domains", domains: [crateDir] };
    }
    return { kind: "full", fullReasonCode: "unregistered-path" };
  }
  if (path.startsWith("backend/tests/")) return classifyTestPath(path);
  return { kind: "full", fullReasonCode: "shared-base" };
}

export function planBackendTestScope(
  changedPaths: readonly string[],
  options: BackendTestScopeOptions = {},
): BackendTestScopePlan {
  const normalizedPaths = changedPaths.map(normalizePath);
  if (options.forceFull === true) {
    return fullPlan(normalizedPaths, "forced-full", "forced-full: forceFull");
  }
  if (options.event !== undefined && FULL_EVENTS.includes(options.event)) {
    return fullPlan(normalizedPaths, "forced-full", `forced-full: event=${options.event}`);
  }
  const seedDomains = new Set<string>();
  const seedExtCrates = new Set<string>();
  for (const path of normalizedPaths) {
    const classification = classifyPath(path);
    if (classification.kind === "full") {
      return fullPlan(
        normalizedPaths,
        classification.fullReasonCode,
        `${classification.fullReasonCode}: ${path}`,
      );
    }
    if (classification.kind === "domains") {
      for (const domain of classification.domains) seedDomains.add(domain);
    } else if (classification.kind === "ext") {
      seedExtCrates.add(classification.crate);
    }
  }
  if (seedDomains.size > MULTI_DOMAIN_THRESHOLD) {
    return fullPlan(
      normalizedPaths,
      "multi-domain-threshold",
      `multi-domain-threshold: ${seedDomains.size} domains > ${MULTI_DOMAIN_THRESHOLD} (${sortedUnique(seedDomains).join(",")})`,
    );
  }
  const scopesByDomain = new Map(DOMAIN_TEST_SCOPES.map((scope) => [scope.domain, scope]));
  const seeds = sortedUnique(seedDomains)
    .map((domain) => scopesByDomain.get(domain))
    .filter((scope): scope is DomainTestScope => scope !== undefined);
  const features = sortedUnique(seeds.flatMap((scope) => scope.features));
  const integrationTargets = sortedUnique([
    ...seeds.flatMap((scope) => scope.integrationTargets),
    ...(features.length > 0 ? ["e2e"] : []),
  ]);
  const crates = sortedUnique(seeds.map((scope) => scope.crate));
  return {
    mode: "scoped",
    fullReasonCode: null,
    fullReason: null,
    changedPaths: [...normalizedPaths],
    domains: sortedUnique(seedDomains),
    crates,
    extCrates: sortedUnique(seedExtCrates),
    dependentCrates: directDependentCrates(crates, options.packages),
    integrationTargets,
    features,
    e2eFeaturesEnvValue: features.join(","),
  };
}

interface CliOptions {
  readonly forceFull: boolean;
  readonly event: BackendTestScopeEvent | undefined;
  readonly paths: string[] | null;
  readonly base: string | null;
}

function parseCliArgs(argv: readonly string[]): CliOptions {
  return parseScopeCliArgs(argv, {
    mapEvent: (raw) => {
      if (!["main-push", "schedule", "pull-request", "local"].includes(raw)) {
        throw new Error(`未知事件: ${raw}`);
      }
      return raw as BackendTestScopeEvent;
    },
    allowEmptyBase: false,
    forceFullFlags: ["--full", "--all"],
    supportPositionalPaths: true,
    usage:
      "backend-test-scope.ts [--full|--all] [--event <main-push|schedule|pull-request|local>] [--paths <逗号分隔路径>] [--base <ref>] [路径...]",
  });
}

async function main(): Promise<void> {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const options = parseCliArgs(process.argv.slice(2));
  const changedPaths =
    options.paths ?? collectChangedPaths({ base: options.base, ci: false, cwd: root });
  const plan = planBackendTestScope(changedPaths, {
    forceFull: options.forceFull,
    event: options.event,
    packages: options.forceFull ? null : loadCargoPackages(root),
  });
  console.log(JSON.stringify(plan, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
