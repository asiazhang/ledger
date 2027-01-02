import { computed, effect, signal } from "nsh";
import {
  LedgerAccounts,
  LedgerCategories,
  LedgerCurrencies,
  LedgerInsurer,
  LedgerMerchants,
  LedgerRuntime,
  LedgerSettings,
  createLatestWins,
  subscribeLedgerEvents,
  type NativeEvent,
} from "../api";
import { reportAppError } from "./desktop";
import {
  isFundingCandidateAccount,
  type Account,
  type Category,
  type Currency,
  type Insurer,
  type Merchant,
  type Syncable,
} from "../types";

export const REFERENCE_DEFERRED_REFRESH_MS = 300;

export type ReferenceKind =
  | "currencies"
  | "accounts"
  | "categories"
  | "merchants"
  | "insurers"
  | "settings";

export type LedgerEntityScope =
  | ReferenceKind
  | "transactions"
  | "budgets"
  | "scheduled"
  | "savings_goals"
  | "policies"
  | "items"
  | "physical_assets"
  | "loans"
  | "pension"
  | "instruments"
  | "holdings"
  | "prices";

export const INVESTMENT_LEDGER_SCOPES: readonly LedgerEntityScope[] = [
  "holdings",
  "instruments",
  "accounts",
  "transactions",
  "prices",
  "currencies",
  "settings",
];

const REFERENCE_KINDS: ReferenceKind[] = [
  "currencies",
  "accounts",
  "categories",
  "merchants",
  "insurers",
  "settings",
];

export type ReferenceStatus = "idle" | "loading" | "ready" | "error";

interface ReferenceSnapshot {
  currencies?: Currency[];
  accounts?: Account[];
  categories?: Category[];
  merchants?: Merchant[];
  insurers?: Insurer[];
  baseCurrency?: string;
  logLevel?: string;
}

function splitDeleted<T extends Syncable & { id: string }>(
  all: T[],
): { active: T[]; deleted: Map<string, T> } {
  return {
    active: all.filter((r) => !r.is_deleted),
    deleted: new Map(all.filter((r) => r.is_deleted).map((r) => [r.id, r])),
  };
}

function parseEventScopes(payload: unknown): Set<string> | null {
  let candidates: unknown[] = [];
  if (Array.isArray(payload)) candidates = payload;
  else if (typeof payload === "string") candidates = [payload];
  else if (payload !== null && typeof payload === "object") {
    const record = payload as { kinds?: unknown; entities?: unknown; tables?: unknown };
    const found = [record.kinds, record.entities, record.tables].find(Array.isArray);
    candidates = found ?? [];
  }
  const scopes = candidates
    .filter((k): k is string => typeof k === "string")
    .map((k) => k.trim())
    .filter((k) => k.length > 0);
  if (scopes.length === 0 || scopes.includes("*")) return null;
  return new Set(scopes);
}

export function matchesLedgerChangedScope(
  payload: unknown,
  scopes?: readonly LedgerEntityScope[],
): boolean {
  if (!scopes || scopes.length === 0) return true;
  const eventScopes = parseEventScopes(payload);
  if (!eventScopes) return true;
  return scopes.some((scope) => eventScopes.has(scope));
}

function applyLatestEventSeq(onSeq: (seq: number) => void): void {
  try {
    const value = LedgerRuntime.latestEventSeq() as unknown;
    if (typeof value === "number") {
      if (Number.isFinite(value) && value > 0) onSeq(value);
      return;
    }
    if (value && typeof (value as PromiseLike<unknown>).then === "function") {
      void Promise.resolve(value).then(
        (resolved) => {
          if (typeof resolved === "number" && Number.isFinite(resolved) && resolved > 0) {
            onSeq(resolved);
          }
        },
        () => {},
      );
    }
  } catch {}
}

export const currencies = signal<Currency[]>([]);
export const accounts = signal<Account[]>([]);
export const categories = signal<Category[]>([]);
export const merchants = signal<Merchant[]>([]);
export const insurers = signal<Insurer[]>([]);
export const baseCurrency = signal<string>("CNY");
export const logLevel = signal<string>("info");

function splitHiddenAccounts(all: Account[]): {
  visible: Account[];
  hidden: Map<string, Account>;
} {
  return {
    visible: all.filter((a) => !a.is_hidden),
    hidden: new Map(all.filter((a) => a.is_hidden).map((a) => [a.id, a])),
  };
}

export const deletedCategories = signal<Map<string, Category>>(new Map());
export const deletedMerchants = signal<Map<string, Merchant>>(new Map());
export const deletedInsurers = signal<Map<string, Insurer>>(new Map());
export const hiddenAccounts = signal<Map<string, Account>>(new Map());

export const referenceStatus = signal<ReferenceStatus>("idle");
export const referenceError = signal<string | null>(null);
export const referenceVersion = signal(0);
export const lastEventName = signal<string | null>(null);

const latestWins = createLatestWins();
let owedKinds: Set<ReferenceKind> | null = null;
let formConsumerCount = 0;
let deferredKinds: Set<ReferenceKind> | null = null;
let deferredTimer: number | undefined;
let unsubscribeEvents: (() => void) | null = null;

async function loadSnapshot(kinds: Set<ReferenceKind> | null): Promise<ReferenceSnapshot> {
  const all = kinds === null;
  const [cs, as, catsAll, msAll, insAll, baseCur, lvl] = await Promise.all([
    all || kinds.has("currencies")
      ? (LedgerCurrencies.listCurrencies() as Promise<Currency[]>)
      : undefined,
    all || kinds.has("accounts")
      ? (LedgerAccounts.listAccounts(true) as Promise<Account[]>)
      : undefined,
    all || kinds.has("categories")
      ? (LedgerCategories.listCategories(true) as Promise<Category[]>)
      : undefined,
    all || kinds.has("merchants")
      ? (LedgerMerchants.listMerchants(true) as Promise<Merchant[]>)
      : undefined,
    all || kinds.has("insurers")
      ? (LedgerInsurer.listInsurers(true) as Promise<Insurer[]>)
      : undefined,
    all || kinds.has("settings")
      ? (LedgerSettings.getBaseCurrency() as Promise<{ code: string }>)
      : undefined,
    all || kinds.has("settings")
      ? (LedgerSettings.getLogLevel() as Promise<{ level: string }>)
      : undefined,
  ]);
  return {
    currencies: cs,
    accounts: as,
    categories: catsAll,
    merchants: msAll,
    insurers: insAll,
    baseCurrency: baseCur?.code,
    logLevel: lvl?.level,
  };
}

function applySnapshot(snapshot: ReferenceSnapshot): void {
  if (snapshot.currencies) currencies.set(snapshot.currencies);
  if (snapshot.accounts) {
    const accs = splitHiddenAccounts(snapshot.accounts);
    accounts.set(accs.visible);
    hiddenAccounts.set(accs.hidden);
  }
  if (snapshot.categories) {
    const cats = splitDeleted(snapshot.categories);
    categories.set(cats.active);
    deletedCategories.set(cats.deleted);
  }
  if (snapshot.merchants) {
    const ms = splitDeleted(snapshot.merchants);
    merchants.set(ms.active);
    deletedMerchants.set(ms.deleted);
  }
  if (snapshot.insurers) {
    const ins = splitDeleted(snapshot.insurers);
    insurers.set(ins.active);
    deletedInsurers.set(ins.deleted);
  }
  if (snapshot.baseCurrency) baseCurrency.set(snapshot.baseCurrency);
  if (snapshot.logLevel) logLevel.set(snapshot.logLevel);
  referenceVersion.set(referenceVersion() + 1);
}

async function rawRefresh(): Promise<void> {
  const kinds = owedKinds;
  owedKinds = null;
  referenceStatus.set("loading");
  referenceError.set(null);
  try {
    const outcome = await latestWins.run(() => loadSnapshot(kinds));
    if (outcome.stale) return;
    applySnapshot(outcome.value);
    referenceStatus.set("ready");
  } catch (err) {
    referenceError.set(reportAppError(err));
    referenceStatus.set("error");
  }
}

function cancelDeferred(): void {
  if (deferredTimer !== undefined) {
    clearTimeout(deferredTimer);
    deferredTimer = undefined;
  }
  deferredKinds = null;
}

export function refreshReferenceData(): Promise<void> {
  cancelDeferred();
  owedKinds = null;
  return rawRefresh();
}

export async function refreshReferenceKinds(kinds: Iterable<ReferenceKind>): Promise<void> {
  const set = new Set(kinds);
  if (set.size === 0) return;
  owedKinds = owedKinds ? new Set([...owedKinds, ...set]) : set;
  await rawRefresh();
  if (owedKinds && owedKinds.size > 0) {
    await refreshReferenceKinds([...owedKinds]);
  }
}

export async function flushDeferredReferenceRefresh(): Promise<void> {
  const kinds = deferredKinds;
  deferredKinds = null;
  if (deferredTimer !== undefined) {
    clearTimeout(deferredTimer);
    deferredTimer = undefined;
  }
  if (!kinds || kinds.size === 0) return;
  if (kinds.size === REFERENCE_KINDS.length) {
    await rawRefresh();
  } else {
    await refreshReferenceKinds(kinds);
  }
}

function scheduleDeferred(): void {
  if (deferredTimer !== undefined) clearTimeout(deferredTimer);
  deferredTimer = setTimeout(() => {
    deferredTimer = undefined;
    void flushDeferredReferenceRefresh();
  }, REFERENCE_DEFERRED_REFRESH_MS);
}

export function handleLedgerChanged(payload: unknown): void {
  const scopes = parseEventScopes(payload);
  const kinds =
    scopes === null
      ? null
      : new Set(
          [...scopes].filter((k): k is ReferenceKind => (REFERENCE_KINDS as string[]).includes(k)),
        );
  if (kinds !== null && kinds.size === 0) return;
  if (formConsumerCount > 0) {
    if (kinds) void refreshReferenceKinds(kinds);
    else void rawRefresh();
    return;
  }
  deferredKinds = kinds ? new Set([...(deferredKinds ?? []), ...kinds]) : new Set(REFERENCE_KINDS);
  scheduleDeferred();
}

export function registerFormConsumer(): () => void {
  formConsumerCount += 1;
  if (deferredKinds) void flushDeferredReferenceRefresh();
  return () => {
    formConsumerCount = Math.max(0, formConsumerCount - 1);
  };
}

const eventListeners = new Set<(event: NativeEvent) => void>();

export interface LedgerChangeSubscriptionOptions {
  scopes?: readonly LedgerEntityScope[];
  debounceMs?: number;
  includePricesChanged?: boolean;
  includeScheduledCatchUp?: boolean;
  when?: () => boolean;
}

export interface LedgerChangeSubscription {
  unsubscribe: () => void;
  cancel: () => void;
  markRefreshed: () => void;
}

export function onLedgerEvent(handler: (event: NativeEvent) => void): () => void {
  eventListeners.add(handler);
  return () => {
    eventListeners.delete(handler);
  };
}

export function subscribeLedgerChanged(
  handler: () => void,
  options: LedgerChangeSubscriptionOptions = {},
): LedgerChangeSubscription {
  const debounceMs = options.debounceMs ?? REFERENCE_DEFERRED_REFRESH_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let seenSeq = 0;
  let active = true;
  let dirtyWhileHidden = false;
  const isVisible = () => (options.when ? options.when() : true);

  const cancel = () => {
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const markRefreshed = () => {
    dirtyWhileHidden = false;
    cancel();
    applyLatestEventSeq((latest) => {
      if (latest > seenSeq) seenSeq = latest;
    });
  };

  const schedule = () => {
    if (!active) return;
    if (debounceMs <= 0) {
      handler();
      return;
    }
    cancel();
    timer = setTimeout(() => {
      timer = undefined;
      if (active) handler();
    }, debounceMs);
  };

  const off = onLedgerEvent((ev) => {
    if (!active) return;
    const isLedgerChanged = ev.event === "ledger:changed";
    const isPricesChanged =
      options.includePricesChanged === true && ev.event === "ledger:prices-changed";
    const isScheduledCatchUp =
      options.includeScheduledCatchUp === true && ev.event === "ledger:scheduled-catch-up";
    if (!isLedgerChanged && !isPricesChanged && !isScheduledCatchUp) return;
    if (isLedgerChanged && !matchesLedgerChangedScope(ev.payload, options.scopes)) return;
    if (typeof ev.seq === "number" && ev.seq > 0 && ev.seq <= seenSeq) return;
    if (!isVisible()) {
      dirtyWhileHidden = true;
      return;
    }
    schedule();
  });

  if (options.when) {
    effect(() => {
      if (!active) return;
      if (options.when!() && dirtyWhileHidden) {
        dirtyWhileHidden = false;
        schedule();
      }
    });
  }

  const unsubscribe = () => {
    active = false;
    cancel();
    off();
  };

  return { unsubscribe, cancel, markRefreshed };
}

export function startReferencePushSync(): () => void {
  if (unsubscribeEvents) return unsubscribeEvents;
  unsubscribeEvents = subscribeLedgerEvents((event) => {
    lastEventName.set(event.event);
    if (event.event === "ledger:changed") {
      handleLedgerChanged(event.payload);
    }
    for (const listener of eventListeners) {
      listener(event);
    }
  });
  return () => {
    stopReferencePushSync();
  };
}

export function stopReferencePushSync(): void {
  cancelDeferred();
  if (unsubscribeEvents) {
    unsubscribeEvents();
    unsubscribeEvents = null;
  }
}

const currencyMap = computed(() => {
  const map = new Map<string, Currency>();
  for (const c of currencies()) map.set(c.code, c);
  return map;
});

const accountMap = computed(() => {
  const map = new Map<string, Account>();
  for (const a of accounts()) map.set(a.id, a);
  return map;
});

const categoryMap = computed(() => {
  const map = new Map<string, Category>();
  for (const c of categories()) map.set(c.id, c);
  return map;
});

const merchantMap = computed(() => {
  const map = new Map<string, Merchant>();
  for (const m of merchants()) map.set(m.id, m);
  return map;
});

const insurerMap = computed(() => {
  const map = new Map<string, Insurer>();
  for (const i of insurers()) map.set(i.id, i);
  return map;
});

export function currencyByCode(code: string): Currency | undefined {
  return currencyMap().get(code);
}

export function accountById(id: string): Account | undefined {
  return accountMap().get(id) ?? hiddenAccounts().get(id);
}

export function selectableAccounts(): Account[] {
  return accounts().filter((a) => !a.is_archived);
}

export function fundingCandidateAccounts(): Account[] {
  return accounts().filter((a) => isFundingCandidateAccount(a.type) && !a.is_archived);
}

export function categoryById(id: string): Category | undefined {
  return categoryMap().get(id) ?? deletedCategories().get(id);
}

export function categoryPath(id: string | null | undefined): string {
  if (!id) return "";
  const cat = categoryById(id);
  if (!cat) return "";
  if (cat.parent_id) {
    const parent = categoryById(cat.parent_id);
    if (parent) return `${parent.name} > ${cat.name}`;
  }
  return cat.name;
}

export function merchantById(id: string): Merchant | undefined {
  return merchantMap().get(id) ?? deletedMerchants().get(id);
}

export function insurerById(id: string): Insurer | undefined {
  return insurerMap().get(id) ?? deletedInsurers().get(id);
}

export function resetReferenceStore(): void {
  stopReferencePushSync();
  latestWins.cancel();
  owedKinds = null;
  formConsumerCount = 0;
  currencies.set([]);
  accounts.set([]);
  categories.set([]);
  merchants.set([]);
  insurers.set([]);
  baseCurrency.set("CNY");
  logLevel.set("info");
  deletedCategories.set(new Map());
  deletedMerchants.set(new Map());
  deletedInsurers.set(new Map());
  hiddenAccounts.set(new Map());
  referenceStatus.set("idle");
  referenceError.set(null);
  referenceVersion.set(0);
  lastEventName.set(null);
}
