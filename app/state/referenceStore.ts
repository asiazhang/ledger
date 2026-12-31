import { computed, signal } from "nsh";
import {
  LedgerAccounts,
  LedgerCategories,
  LedgerCurrencies,
  LedgerInsurer,
  LedgerMerchants,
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

function parseReferenceKinds(payload: unknown): Set<ReferenceKind> | null {
  let candidates: unknown[] = [];
  if (Array.isArray(payload)) candidates = payload;
  else if (typeof payload === "string") candidates = [payload];
  else if (payload !== null && typeof payload === "object") {
    const record = payload as { kinds?: unknown; entities?: unknown; tables?: unknown };
    const found = [record.kinds, record.entities, record.tables].find(Array.isArray);
    candidates = found ?? [];
  }
  const kinds = candidates.filter(
    (k): k is ReferenceKind => typeof k === "string" && (REFERENCE_KINDS as string[]).includes(k),
  );
  return kinds.length > 0 ? new Set(kinds) : null;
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
  const kinds = parseReferenceKinds(payload);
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

export function onLedgerEvent(handler: (event: NativeEvent) => void): () => void {
  eventListeners.add(handler);
  return () => {
    eventListeners.delete(handler);
  };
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
