import { defineStore } from "pinia";
import { ref, computed } from "vue";
import { listen } from "@tauri-apps/api/event";
import { api } from "@ledger/api";
import { createPushFirstList } from "@/composables/push-first-list";
import { isInvestmentAccount } from "@/accounts/account-drilldown";
import {
  isFundingCandidateAccount,
  type Account,
  type Category,
  type Currency,
  type Insurer,
  type Merchant,
  type Syncable,
} from "@ledger/types";
import {
  rootCategories as pureRootCategories,
  categoryChildren as pureCategoryChildren,
  buildCategoryPathMap as pureBuildCategoryPathMap,
  buildCategoryTree as pureBuildCategoryTree,
  type CategoryTreeNode,
} from "@ledger/utils/category-tree";

function splitDeleted<T extends Syncable & { id: string }>(
  all: T[],
): { active: T[]; deleted: Map<string, T> } {
  return {
    active: all.filter((r) => !r.is_deleted),
    deleted: new Map(all.filter((r) => r.is_deleted).map((r) => [r.id, r])),
  };
}

export const REFERENCE_DEFERRED_REFRESH_MS = 300;

export type ReferenceKind = "currencies" | "accounts" | "categories" | "merchants" | "insurers";

const REFERENCE_KINDS: ReferenceKind[] = [
  "currencies",
  "accounts",
  "categories",
  "merchants",
  "insurers",
];

interface ReferenceSnapshot {
  currencies?: Currency[];
  accounts?: Account[];
  categories?: Category[];
  merchants?: Merchant[];
  insurers?: Insurer[];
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

export const useReferenceStore = defineStore("reference", () => {
  const currencies = ref<Currency[]>([]);
  const accounts = ref<Account[]>([]);
  const categories = ref<Category[]>([]);
  const merchants = ref<Merchant[]>([]);
  const insurers = ref<Insurer[]>([]);

  const deletedMerchants = ref(new Map<string, Merchant>());

  const deletedCategories = ref(new Map<string, Category>());

  const deletedInsurers = ref(new Map<string, Insurer>());

  let owedKinds: Set<ReferenceKind> | null = null;
  let formConsumerCount = 0;
  let deferredKinds: Set<ReferenceKind> | null = null;
  let deferredTimer: ReturnType<typeof setTimeout> | undefined;

  async function loadSnapshot(kinds: Set<ReferenceKind> | null): Promise<ReferenceSnapshot> {
    const all = kinds === null;
    const [cs, as, catsAll, msAll, insAll] = await Promise.all([
      all || kinds.has("currencies") ? api.listCurrencies() : undefined,
      all || kinds.has("accounts") ? api.listAccounts() : undefined,
      all || kinds.has("categories") ? api.listCategories({ includeDeleted: true }) : undefined,
      all || kinds.has("merchants") ? api.listMerchants({ includeDeleted: true }) : undefined,
      all || kinds.has("insurers") ? api.listInsurers({ includeDeleted: true }) : undefined,
    ]);
    return {
      currencies: cs,
      accounts: as,
      categories: catsAll,
      merchants: msAll,
      insurers: insAll,
    };
  }

  function applySnapshot(snapshot: ReferenceSnapshot) {
    if (snapshot.currencies) currencies.value = snapshot.currencies;
    if (snapshot.accounts) accounts.value = snapshot.accounts;
    if (snapshot.categories) {
      const cats = splitDeleted(snapshot.categories);
      categories.value = cats.active;
      deletedCategories.value = cats.deleted;
    }
    if (snapshot.merchants) {
      const ms = splitDeleted(snapshot.merchants);
      merchants.value = ms.active;
      deletedMerchants.value = ms.deleted;
    }
    if (snapshot.insurers) {
      const ins = splitDeleted(snapshot.insurers);
      insurers.value = ins.active;
      deletedInsurers.value = ins.deleted;
    }
  }

  const {
    status,
    error,
    version,
    refresh: rawRefresh,
  } = createPushFirstList<ReferenceSnapshot>(
    () => {
      const kinds = owedKinds;
      owedKinds = null;
      return loadSnapshot(kinds);
    },
    applySnapshot,
    { subscribeChanged: false },
  );

  function cancelDeferred(): void {
    if (deferredTimer !== undefined) {
      clearTimeout(deferredTimer);
      deferredTimer = undefined;
    }
    deferredKinds = null;
  }

  function refresh(): Promise<void> {
    cancelDeferred();
    return rawRefresh();
  }

  async function refreshKinds(kinds: Iterable<ReferenceKind>): Promise<void> {
    const set = new Set(kinds);
    if (set.size === 0) return;
    owedKinds = owedKinds ? new Set([...owedKinds, ...set]) : set;
    await rawRefresh();
    if (owedKinds && owedKinds.size > 0) await refreshKinds([...owedKinds]);
  }

  async function flushDeferred(): Promise<void> {
    const kinds = deferredKinds;
    deferredKinds = null;
    if (deferredTimer !== undefined) {
      clearTimeout(deferredTimer);
      deferredTimer = undefined;
    }
    if (!kinds || kinds.size === 0) return;
    if (kinds.size === REFERENCE_KINDS.length) await rawRefresh().catch(() => {});
    else await refreshKinds(kinds).catch(() => {});
  }

  function scheduleDeferred(): void {
    if (deferredTimer !== undefined) clearTimeout(deferredTimer);
    deferredTimer = setTimeout(() => {
      deferredTimer = undefined;
      void flushDeferred();
    }, REFERENCE_DEFERRED_REFRESH_MS);
  }

  function handleChanged(payload: unknown): void {
    const kinds = parseReferenceKinds(payload);
    if (formConsumerCount > 0) {
      if (kinds) void refreshKinds(kinds).catch(() => {});
      else void rawRefresh().catch(() => {});
      return;
    }
    deferredKinds = kinds
      ? new Set([...(deferredKinds ?? []), ...kinds])
      : new Set(REFERENCE_KINDS);
    scheduleDeferred();
  }

  listen("ledger:changed", (event) => {
    handleChanged(event.payload);
  }).catch(() => {});

  function registerFormConsumer(): () => void {
    formConsumerCount += 1;
    if (deferredKinds) void flushDeferred();
    return () => {
      formConsumerCount = Math.max(0, formConsumerCount - 1);
    };
  }

  const currencyMap = computed(() => {
    const m = new Map<string, Currency>();
    currencies.value.forEach((c) => m.set(c.code, c));
    return m;
  });

  const categoryMap = computed(() => {
    const m = new Map<string, Category>();
    deletedCategories.value.forEach((d) => m.set(d.id, d));
    categories.value.forEach((c) => m.set(c.id, c));
    return m;
  });

  const accountMap = computed(() => {
    const m = new Map<string, Account>();
    accounts.value.forEach((a) => m.set(a.id, a));
    return m;
  });

  const merchantMap = computed(() => {
    const m = new Map<string, Merchant>();
    deletedMerchants.value.forEach((d) => m.set(d.id, d));
    merchants.value.forEach((m2) => m.set(m2.id, m2));
    return m;
  });

  const merchantByName = computed(() => {
    const m = new Map<string, Merchant>();
    merchants.value.forEach((m2) => m.set(m2.name, m2));
    return m;
  });

  const insurerMap = computed(() => {
    const m = new Map<string, Insurer>();
    deletedInsurers.value.forEach((d) => m.set(d.id, d));
    insurers.value.forEach((i) => m.set(i.id, i));
    return m;
  });

  const insurerByName = computed(() => {
    const m = new Map<string, Insurer>();
    insurers.value.forEach((i) => m.set(i.name, i));
    return m;
  });

  const rootCategories = computed(() => pureRootCategories(categories.value));

  const expenseCategories = computed(() => categories.value.filter((c) => c.kind === "expense"));
  const incomeCategories = computed(() => categories.value.filter((c) => c.kind === "income"));

  const selectableAccounts = computed(() => accounts.value.filter((a) => !a.is_archived));

  const selectableAccountOptions = computed(() =>
    selectableAccounts.value.map((a) => ({ label: a.name, value: a.id })),
  );

  const investmentAccounts = computed(() => accounts.value.filter(isInvestmentAccount));

  const investmentAccountOptions = computed(() =>
    investmentAccounts.value.map((a) => ({ label: a.name, value: a.id })),
  );

  const selectableInvestmentAccountOptions = computed(() =>
    investmentAccounts.value
      .filter((a) => !a.is_archived)
      .map((a) => ({ label: a.name, value: a.id })),
  );

  const fundingCandidateAccounts = computed(() =>
    accounts.value.filter((a) => isFundingCandidateAccount(a.type) && !a.is_archived),
  );

  function categoryChildren(parentId: string): Category[] {
    return pureCategoryChildren(categories.value, parentId);
  }

  const categoryPathMap = computed(() => pureBuildCategoryPathMap(categoryMap.value.values()));

  function categoryPath(id: string | null | undefined): string {
    return categoryPathMap.value.get(id ?? "") ?? "";
  }

  function categoryDisplayName(id: string | null | undefined, fallback: string): string {
    return categoryPath(id) || fallback;
  }

  function treeCategoryOptions(kind: Category["kind"]): CategoryTreeNode[] {
    return pureBuildCategoryTree(categories.value, { kind });
  }

  function getCurrency(code: string): Currency | undefined {
    return currencyMap.value.get(code);
  }

  return {
    currencies,
    accounts,
    categories,
    merchants,
    insurers,
    deletedMerchants,
    deletedInsurers,
    status,
    error,
    version,
    currencyMap,
    categoryMap,
    accountMap,
    merchantMap,
    merchantByName,
    insurerMap,
    insurerByName,
    rootCategories,
    expenseCategories,
    incomeCategories,
    investmentAccounts,
    investmentAccountOptions,
    selectableAccounts,
    selectableAccountOptions,
    selectableInvestmentAccountOptions,
    fundingCandidateAccounts,
    categoryChildren,
    categoryPath,
    categoryDisplayName,
    treeCategoryOptions,
    refresh,
    refreshKinds,
    registerFormConsumer,
    getCurrency,
  };
});
