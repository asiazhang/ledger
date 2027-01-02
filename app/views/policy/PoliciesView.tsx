import { cleanup, computed, effect, signal, Text, View, type InputRef } from "nsh";
import { Button, Input, type DataTableColumn, type DataTableSort } from "nsh/base";
import { LedgerPolicy } from "../../api";
import {
  ActionIcon,
  AppDialog,
  Field,
  ModalCard,
  MoneyInput,
  ScrollableDataTable,
  SingleSelect,
  compareNullableNumber,
  compareNullableText,
  matchLabel,
  sortRows,
} from "../../components";
import { t } from "nsh/i18n";
import { formatAmount, formatCount } from "../../money";
import { todayIsoDate } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { showShortcutHints, touchControlHeight } from "../../state/responsive";
import { bindViewShortcuts, GUIDE_SHORTCUT, SEARCH_SHORTCUT } from "../../state/shortcuts";
import {
  baseCurrency,
  currencies,
  currencyByCode,
  insurerById,
  insurers,
  subscribeLedgerChanged,
} from "../../state/referenceStore";
import { currentRoute, setRouteQuery } from "../../state/router";
import { toastSuccess, toastWarning } from "../../state/toast";
import type { Policy, PolicyInput, PolicyStats } from "../../types";
import { InsurerManager } from "./InsurerManager";
import { PolicyDetailModal } from "./PolicyDetailModal";
import { PolicyGuideModal } from "./PolicyGuideModal";
import {
  daysUntilPolicyExpiry,
  isPolicyExpired,
  policyPeriodProgress,
  policyStatAmountText,
} from "./policyHelpers";

interface PolicyRow {
  id: string;
  insurer: string;
  product: string;
  number: string;
  period: string;
  expiry: string;
  coverage: string;
  paid: string;
  inflow: string;
  actions: string;
}

const inputCls =
  "h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground";

const POLICY_STATUS_SHORTCUT_HINT: Record<"all" | "active" | "expired", string> = {
  all: "a",
  active: "u",
  expired: "d",
};

export function PoliciesView() {
  const policies = signal<Policy[]>([]);
  const statsList = signal<PolicyStats[]>([]);
  const loading = signal(false);
  const loadError = signal<string | null>(null);
  const searchTerm = signal("");
  const statusFilter = signal<"all" | "active" | "expired">("all");
  const tableSort = signal<DataTableSort | null>(null);

  const formOpen = signal(false);
  const editing = signal<Policy | null>(null);
  const deleting = signal<Policy | null>(null);
  const viewing = signal<Policy | null>(null);
  const insurersOpen = signal(currentRoute().query?.policyTab === "insurers");
  const insurerInlineActive = signal(false);
  const guideOpen = signal(false);
  const saving = signal(false);
  let searchInputRef: InputRef | undefined;

  const policyCountByInsurer = computed(() => {
    const counts = new Map<string, number>();
    for (const p of policies()) {
      counts.set(p.insurer_id, (counts.get(p.insurer_id) ?? 0) + 1);
    }
    return counts;
  });

  const openInsurersModal = () => {
    insurersOpen.set(true);
  };
  const closeInsurersModal = () => {
    insurersOpen.set(false);
    if (currentRoute().query?.policyTab === "insurers") {
      setRouteQuery({ policyTab: undefined });
    }
  };

  effect(() => {
    if (currentRoute().query?.policyTab === "insurers" && !insurersOpen()) {
      queueMicrotask(() => {
        if (mounted && currentRoute().query?.policyTab === "insurers") {
          insurersOpen.set(true);
        }
      });
    }
  });

  const insurerId = signal("");
  const policyNumber = signal("");
  const productName = signal("");
  const startDate = signal(todayIsoDate());
  const endDate = signal("");
  const coverageCents = signal<number | null>(null);
  const coverageCurrency = signal(baseCurrency());
  const note = signal("");

  const statsById = computed(() => {
    const map = new Map<string, PolicyStats>();
    for (const s of statsList()) map.set(s.policy_id, s);
    return map;
  });

  const load = async () => {
    loading.set(true);
    loadError.set(null);
    try {
      const [list, stats] = await Promise.all([
        LedgerPolicy.listPolicies() as Promise<Policy[]>,
        LedgerPolicy.listPolicyStats() as Promise<PolicyStats[]>,
      ]);
      policies.set(list);
      statsList.set(stats);
    } catch (err) {
      loadError.set(reportAppError(err));
    } finally {
      loading.set(false);
    }
  };

  void load();

  let mounted = true;
  const ledgerSub = subscribeLedgerChanged(
    () => {
      void load();
    },
    { scopes: ["policies", "insurers", "transactions", "currencies"] },
  );
  const reloadAfterWrite = () => {
    ledgerSub.markRefreshed();
    return load();
  };
  const focusSearch = () => {
    searchInputRef?.focus();
  };
  const unbindShortcuts = bindViewShortcuts({
    [SEARCH_SHORTCUT]: focusSearch,
    a: () => statusFilter.set("all"),
    u: () => statusFilter.set("active"),
    d: () => statusFilter.set("expired"),
    n: () => {
      editing.set(null);
      formOpen.set(true);
    },
    c: () => openInsurersModal(),
    [GUIDE_SHORTCUT]: () => guideOpen.set(true),
    escape: () => {
      if (searchTerm().length > 0) {
        searchTerm.set("");
      }
      searchInputRef?.blur();
    },
  });
  cleanup(() => {
    mounted = false;
    ledgerSub.unsubscribe();
    unbindShortcuts();
  });

  effect(() => {
    if (!formOpen()) return;
    const target = editing();
    queueMicrotask(() => {
      if (!mounted || !formOpen()) return;
      if (target) {
        insurerId.set(target.insurer_id);
        policyNumber.set(target.policy_number);
        productName.set(target.product_name);
        startDate.set(target.start_date);
        endDate.set(target.end_date ?? "");
        coverageCents.set(target.coverage_amount_cents);
        coverageCurrency.set(target.coverage_currency_code ?? baseCurrency());
        note.set(target.note ?? "");
      } else {
        insurerId.set(insurers()[0]?.id ?? "");
        policyNumber.set("");
        productName.set("");
        startDate.set(todayIsoDate());
        endDate.set("");
        coverageCents.set(null);
        coverageCurrency.set(baseCurrency());
        note.set("");
      }
    });
  });

  const expiringSoonCount = () => {
    const map = statsById();
    return policies().filter((p) => {
      if (isPolicyExpired(p, map.get(p.id))) return false;
      const days = daysUntilPolicyExpiry(p);
      return days !== null && days >= 0 && days <= 30;
    }).length;
  };

  const filteredPolicies = computed(() => {
    const map = statsById();
    const term = searchTerm().trim();
    const filter = statusFilter();
    return policies().filter((p) => {
      const exp = isPolicyExpired(p, map.get(p.id));
      if (filter === "expired" && !exp) return false;
      if (filter === "active" && exp) return false;
      if (!term) return true;
      const insName = insurerById(p.insurer_id)?.name ?? "";
      return (
        matchLabel(term, p.product_name) ||
        matchLabel(term, insName) ||
        p.policy_number.toLowerCase().includes(term.toLowerCase())
      );
    });
  });

  const policySortComparators = {
    product: (a: Policy, b: Policy, dir: number) =>
      compareNullableText(a.product_name, b.product_name, dir),
    period: (a: Policy, b: Policy, dir: number) =>
      compareNullableText(a.start_date, b.start_date, dir),
    expiry: (a: Policy, b: Policy, dir: number) => {
      const aExp = isPolicyExpired(a, statsById().get(a.id)) ? 1 : 0;
      const bExp = isPolicyExpired(b, statsById().get(b.id)) ? 1 : 0;
      if (aExp !== bExp) return (aExp - bExp) * dir;
      return compareNullableNumber(daysUntilPolicyExpiry(a), daysUntilPolicyExpiry(b), dir);
    },
    coverage: (a: Policy, b: Policy, dir: number) =>
      compareNullableNumber(a.coverage_amount_cents, b.coverage_amount_cents, dir),
    paid: (a: Policy, b: Policy, dir: number) =>
      compareNullableNumber(
        statsById().get(a.id)?.total_paid_native_cents ?? null,
        statsById().get(b.id)?.total_paid_native_cents ?? null,
        dir,
      ),
    inflow: (a: Policy, b: Policy, dir: number) =>
      compareNullableNumber(
        statsById().get(a.id)?.total_inflow_native_cents ?? null,
        statsById().get(b.id)?.total_inflow_native_cents ?? null,
        dir,
      ),
  };

  const sortedPolicies = computed(() =>
    sortRows(filteredPolicies(), tableSort(), policySortComparators),
  );

  const rows = (): PolicyRow[] => {
    const map = statsById();
    return sortedPolicies().map((p) => {
      const stats = map.get(p.id);
      const exp = isPolicyExpired(p, stats);
      const days = daysUntilPolicyExpiry(p);
      const soon = !exp && days !== null && days >= 0 && days <= 30;
      const expiry = exp
        ? t("policies.expiry.expired")
        : soon
          ? days === 0
            ? t("policies.expiry.expiringToday")
            : t("policies.expiry.daysLeft", { n: days ?? 0 })
          : t("policies.expiry.active");
      const coverage =
        p.coverage_amount_cents !== null && p.coverage_currency_code !== null
          ? formatAmount(p.coverage_amount_cents, currencyByCode(p.coverage_currency_code))
          : "—";
      return {
        id: p.id,
        insurer: insurerById(p.insurer_id)?.name ?? "—",
        product: p.product_name,
        number: p.policy_number,
        period: p.end_date
          ? t("policies.period.range", { start: p.start_date, end: p.end_date })
          : t("policies.period.lifetime", { start: p.start_date }),
        expiry,
        coverage,
        paid: policyStatAmountText(stats, (s) => s.total_paid_native_cents),
        inflow: policyStatAmountText(stats, (s) => s.total_inflow_native_cents),
        actions: "",
      };
    });
  };

  const save = async () => {
    if (saving()) return;
    if (!insurerId() || !policyNumber().trim() || !productName().trim() || !startDate().trim()) {
      toastWarning(t("policies.validation.required"));
      return;
    }
    const cov = coverageCents();
    const input: PolicyInput = {
      insurer_id: insurerId(),
      policy_number: policyNumber().trim(),
      product_name: productName().trim(),
      start_date: startDate().trim(),
      end_date: endDate().trim() || null,
      coverage_amount_cents: cov !== null && cov > 0 ? cov : null,
      coverage_currency_code: cov !== null && cov > 0 ? coverageCurrency() : null,
      note: note().trim() || null,
    };
    saving.set(true);
    try {
      const target = editing();
      if (target) {
        await LedgerPolicy.updatePolicy(target.id, input);
        toastSuccess(t("policies.msg.updated"));
      } else {
        await LedgerPolicy.createPolicy(input);
        toastSuccess(t("policies.msg.created"));
      }
      formOpen.set(false);
      await reloadAfterWrite();
    } catch (err) {
      reportAppError(err);
    } finally {
      saving.set(false);
    }
  };

  const remove = async () => {
    const target = deleting();
    if (!target || saving()) return;
    saving.set(true);
    try {
      await LedgerPolicy.deletePolicy(target.id);
      toastSuccess(t("policies.msg.deleted"));
      deleting.set(null);
      await reloadAfterWrite();
    } catch (err) {
      reportAppError(err);
    } finally {
      saving.set(false);
    }
  };

  const insurerItems = () => insurers().map((i) => ({ title: i.name, value: i.id }));
  const currencyItems = () =>
    currencies().map((c) => ({ title: `${c.code} · ${c.name}`, value: c.code }));

  const columns = (): DataTableColumn[] => [
    {
      key: "product",
      title: t("policies.columns.productName"),
      width: 240,
      sortable: true,
      renderCell: (cell) => {
        const raw = sortedPolicies()[cell.row];
        if (!raw) return <View />;
        const insName = insurerById(raw.insurer_id)?.name ?? "—";
        return (
          <View
            testID={`policy-product-${raw.id}`}
            class="flex-1 justify-center items-start gap-1 py-0.5 min-w-0"
          >
            <Text class="text-[13px] font-semibold text-foreground truncate w-full">
              {cell.text}
            </Text>
            <View class="flex-row items-center gap-1.5 min-w-0 w-full">
              <View
                testID={`policy-insurer-tag-${raw.id}`}
                class="rounded-[4px] bg-muted/80 px-1.5 h-[16px] justify-center shrink-0 max-w-[112px]"
              >
                <Text class="text-[10px] text-muted-foreground truncate">{insName}</Text>
              </View>
              <Text class="text-[10px] text-muted-foreground tabular-nums truncate min-w-0 flex-1">
                {raw.policy_number}
              </Text>
            </View>
          </View>
        );
      },
    },
    {
      key: "period",
      title: t("policies.columns.period"),
      width: 210,
      sortable: true,
      renderCell: (cell) => {
        const raw = sortedPolicies()[cell.row];
        if (!raw) return <View />;
        const prog = policyPeriodProgress(raw, statsById().get(raw.id));
        const pct = prog ? Math.round(prog.ratio * 100) : 0;
        const barCls = !prog
          ? ""
          : prog.expired
            ? "bg-muted-foreground/50"
            : prog.expiringSoon
              ? "bg-warning"
              : "bg-success";
        return (
          <View class="flex-1 justify-center gap-0.5 py-0.5 min-w-0">
            <Text class="text-[12px] leading-[18px] text-foreground tabular-nums whitespace-nowrap">
              {cell.text}
            </Text>
            <If
              when={prog !== null}
              else={
                <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                  {t("policies.row.lifetimeSub")}
                </Text>
              }
            >
              <Text class="text-[10px] text-muted-foreground tabular-nums whitespace-nowrap">
                {prog?.expired
                  ? t("policies.row.expiredFull")
                  : t("policies.row.elapsedPct", { pct: String(pct) })}
              </Text>
              <View
                testID={`policy-period-progress-${raw.id}`}
                class="h-[3px] w-full rounded-full bg-muted overflow-hidden"
              >
                <View class={`h-full rounded-full ${barCls}`} style={{ width: `${pct}%` }} />
              </View>
            </If>
          </View>
        );
      },
    },
    {
      key: "expiry",
      title: t("policies.columns.expiry"),
      width: 112,
      sortable: true,
      renderCell: (cell) => {
        const raw = sortedPolicies()[cell.row];
        if (!raw) return <View />;
        const exp = isPolicyExpired(raw, statsById().get(raw.id));
        const days = daysUntilPolicyExpiry(raw);
        const soon = !exp && days !== null && days >= 0 && days <= 30;
        const badgeCls = exp
          ? "bg-muted border-border"
          : soon
            ? "bg-warning/12 border-warning/30"
            : "bg-success/12 border-success/30";
        const textCls = exp ? "text-muted-foreground" : soon ? "text-warning" : "text-success";
        return (
          <View class="flex-1 flex-row items-center">
            <View
              testID={`policy-status-badge-${raw.id}`}
              class={`rounded-full border px-2 h-5 flex-row items-center justify-center shrink-0 ${badgeCls}`}
            >
              <Text class={`text-[11px] font-medium whitespace-nowrap ${textCls}`}>
                {cell.text}
              </Text>
            </View>
          </View>
        );
      },
    },
    {
      key: "coverage",
      title: t("policies.columns.coverage"),
      width: 132,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const raw = sortedPolicies()[cell.row];
        if (!raw) return <View />;
        const hasCoverage =
          raw.coverage_amount_cents !== null && raw.coverage_currency_code !== null;
        return (
          <View
            testID={`policy-coverage-${raw.id}`}
            class="flex-1 justify-center items-end gap-0.5 py-0.5"
          >
            <Text
              class={`text-[13px] leading-[18px] font-semibold tabular-nums whitespace-nowrap ${
                hasCoverage ? "text-foreground" : "text-muted-foreground"
              }`}
            >
              {cell.text}
            </Text>
            <If when={hasCoverage}>
              <Text class="text-[10px] text-muted-foreground whitespace-nowrap">
                {t("policies.row.coverageSub", { code: raw.coverage_currency_code ?? "" })}
              </Text>
            </If>
          </View>
        );
      },
    },
    {
      key: "paid",
      title: t("policies.columns.paid"),
      width: 120,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const raw = sortedPolicies()[cell.row];
        if (!raw) return <View />;
        const stats = statsById().get(raw.id);
        const hasPaid = (stats?.total_paid_native_cents ?? 0) > 0;
        return (
          <Button
            testID={`policy-paid-${raw.id}`}
            class="flex-1 justify-center items-end gap-0.5 py-0.5 px-1.5 rounded-[5px] hover:bg-accent/50"
            onPress={() => viewing.set(raw)}
          >
            <Text
              class={`text-[12px] leading-[18px] font-medium tabular-nums whitespace-nowrap ${
                hasPaid ? "text-foreground" : "text-muted-foreground"
              }`}
            >
              {cell.text}
            </Text>
            <Text
              class={`text-[10px] whitespace-nowrap ${
                hasPaid ? "text-primary/80" : "text-muted-foreground"
              }`}
            >
              {hasPaid ? t("policies.row.viewPaid") : t("policies.row.noPaid")}
            </Text>
          </Button>
        );
      },
    },
    {
      key: "inflow",
      title: t("policies.columns.inflow"),
      width: 120,
      align: "end",
      sortable: true,
      renderCell: (cell) => {
        const raw = sortedPolicies()[cell.row];
        if (!raw) return <View />;
        const stats = statsById().get(raw.id);
        const hasInflow = (stats?.total_inflow_native_cents ?? 0) > 0;
        return (
          <Button
            testID={`policy-inflow-${raw.id}`}
            class="flex-1 justify-center items-end gap-0.5 py-0.5 px-1.5 rounded-[5px] hover:bg-accent/50"
            onPress={() => viewing.set(raw)}
          >
            <Text
              class={`text-[12px] leading-[18px] font-medium tabular-nums whitespace-nowrap ${
                hasInflow ? "text-success" : "text-muted-foreground"
              }`}
            >
              {cell.text}
            </Text>
            <Text
              class={`text-[10px] whitespace-nowrap ${
                hasInflow ? "text-success/80" : "text-muted-foreground"
              }`}
            >
              {hasInflow ? t("policies.row.viewInflow") : t("policies.row.noInflow")}
            </Text>
          </Button>
        );
      },
    },
    {
      key: "actions",
      title: t("policies.columns.actions"),
      width: 162,
      renderCell: (cell) => {
        const raw = sortedPolicies()[cell.row];
        if (!raw) return <View />;
        return (
          <View class="flex-1 flex-row items-center gap-1">
            <Button
              testID={`policy-detail-btn-${raw.id}`}
              class="h-6 px-2 rounded-[5px] border border-border bg-card hover:bg-accent items-center justify-center"
              onPress={() => viewing.set(raw)}
            >
              <Text class="text-[11px] text-foreground">{t("policies.rowActions.detail")}</Text>
            </Button>
            <Button
              class="h-6 px-2 rounded-[5px] border border-border bg-card hover:bg-accent items-center justify-center"
              onPress={() => {
                editing.set(raw);
                formOpen.set(true);
              }}
            >
              <Text class="text-[11px] text-foreground">{t("policies.rowActions.edit")}</Text>
            </Button>
            <Button
              class="h-6 px-2 rounded-[5px] border border-destructive/40 bg-destructive/10 items-center justify-center"
              onPress={() => deleting.set(raw)}
            >
              <Text class="text-[11px] text-destructive">{t("policies.rowActions.delete")}</Text>
            </Button>
          </View>
        );
      },
    },
  ];

  return (
    <View testID="policies-view" class="flex-1 min-h-0 gap-3 pb-4">
      <View class="rounded-[12px] border border-border bg-card p-3 flex-row flex-wrap items-center justify-between gap-2">
        <View class="flex-row flex-wrap items-center gap-2">
          <View class="w-[220px]">
            <Input
              ref={(el) => {
                searchInputRef = el;
              }}
              testID="policy-search"
              value={searchTerm()}
              class={inputCls}
              onChange={(e: { value?: string; text?: string }) =>
                searchTerm.set(String(e.value ?? e.text ?? ""))
              }
              placeholder={t("policies.searchPlaceholder")}
            />
          </View>
          <View class="flex-row items-center gap-1">
            <Each of={["all", "active", "expired"] as const} key={(s) => s}>
              {(s) => {
                const active = () => statusFilter() === s();
                const hintKey = () => POLICY_STATUS_SHORTCUT_HINT[s()];
                return (
                  <Button
                    testID={`policy-status-filter-${s()}`}
                    class={`h-7 px-2.5 rounded-[5px] border flex-row items-center justify-center gap-1 ${
                      active()
                        ? "border-primary/50 bg-primary/15"
                        : "border-border bg-background hover:bg-accent"
                    }`}
                    onPress={() => statusFilter.set(s())}
                  >
                    <View class="flex-row items-baseline gap-1">
                      <Text
                        class={`text-[11px] whitespace-nowrap ${
                          active() ? "text-primary font-medium" : "text-foreground"
                        }`}
                      >
                        {t(`policies.statusFilter.${s()}`)}
                      </Text>
                      <If when={showShortcutHints()}>
                        <Text
                          class={`text-[10px] whitespace-nowrap ${
                            active() ? "text-primary/75" : "text-muted-foreground"
                          }`}
                        >
                          {hintKey()}
                        </Text>
                      </If>
                    </View>
                  </Button>
                );
              }}
            </Each>
          </View>
          <Text testID="policy-summary" class="text-[12px] text-muted-foreground">
            {t("policies.summaryLine", {
              count: policies().length,
              expiring: expiringSoonCount(),
            })}
          </Text>
        </View>
        <View class="flex-row flex-wrap items-center gap-2">
          <Button
            testID="policy-guide-btn"
            class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5"
            onPress={() => guideOpen.set(true)}
          >
            <ActionIcon name="help" tone="muted" size={13} />
            <Text class="text-[12px] text-foreground whitespace-nowrap">
              {t("policies.guide.button")}
            </Text>
          </Button>
          <Button
            testID="policy-manage-insurers"
            class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1"
            onPress={openInsurersModal}
          >
            <View class="flex-row items-baseline gap-1">
              <Text class="text-[12px] text-foreground whitespace-nowrap">
                {t("policies.manageInsurers")}
              </Text>
              <If when={showShortcutHints()}>
                <Text class="text-[10px] text-muted-foreground">c</Text>
              </If>
            </View>
          </Button>
          <Button
            testID="policy-new"
            class="h-8 px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 flex-row items-center justify-center gap-1"
            onPress={() => {
              editing.set(null);
              formOpen.set(true);
            }}
          >
            <View class="flex-row items-baseline gap-1">
              <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
                {t("policies.newButton")}
              </Text>
              <If when={showShortcutHints()}>
                <Text class="text-[10px] text-primary-foreground/75">n</Text>
              </If>
            </View>
          </Button>
        </View>
      </View>

      <If when={loadError() !== null}>
        <View class="rounded-[8px] border border-warning/40 bg-warning/10 p-3 flex-row items-center justify-between">
          <Text class="text-[12px] text-warning flex-1">{loadError()}</Text>
          <Button
            class="h-7 px-3 rounded-[6px] border border-border bg-card items-center justify-center"
            onPress={() => {
              void load();
            }}
          >
            <Text class="text-[12px] text-foreground">{t("common.retry")}</Text>
          </Button>
        </View>
      </If>

      <View class="flex-1 min-h-[200px] rounded-[12px] border border-border bg-card overflow-hidden">
        <ScrollableDataTable
          testID="policies-data-table"
          columns={columns()}
          data={rows()}
          sort={tableSort()}
          onSortChange={(e) => tableSort.set(e.sort)}
          rowHeight={52}
          headerHeight={32}
          stripe
          loading={loading()}
          class="flex-1 min-h-0 h-full w-full"
          classes={{
            header: "bg-muted/60 border-b border-border/80",
            headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
            row: "border-b border-border/40",
            rowOdd: "bg-muted/25",
            rowHover: "bg-accent/50",
            cell: "text-[12px] text-foreground px-2.5",
          }}
          empty={
            <View class="py-10 px-4 items-center justify-center gap-3">
              <Text
                testID="policy-empty-guide"
                class="text-[13px] text-muted-foreground text-center"
              >
                {t("policies.emptyGuide")}
              </Text>
              <If when={policies().length === 0}>
                <Button
                  testID="policy-empty-guide-btn"
                  class="h-8 px-3 rounded-[6px] border border-border bg-card hover:bg-accent flex-row items-center justify-center gap-1.5"
                  onPress={() => guideOpen.set(true)}
                >
                  <ActionIcon name="help" tone="muted" size={13} />
                  <Text class="text-[12px] text-foreground">{t("policies.guide.button")}</Text>
                </Button>
              </If>
            </View>
          }
        />
      </View>

      <AppDialog
        name="policy-form"
        testID="policy-form-modal"
        open={formOpen}
        onOpenChange={(next) => formOpen.set(next)}
      >
        <ModalCard testID="policy-form-modal-card" width={520} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {editing() ? t("policies.editTitle") : t("policies.createTitle")}
          </Text>
          <Field label={t("policies.columns.insurer")}>
            <SingleSelect
              name="policy-insurer"
              value={insurerId}
              items={insurerItems()}
              onChange={(v) => insurerId.set(v)}
            />
          </Field>
          <View class="flex-row gap-3">
            <View class="flex-1">
              <Field label={t("policies.columns.productName")}>
                <Input
                  testID="policy-product-input"
                  value={productName()}
                  class={inputCls}
                  onChange={(e: { value?: string; text?: string }) =>
                    productName.set(String(e.value ?? e.text ?? ""))
                  }
                />
              </Field>
            </View>
            <View class="flex-1">
              <Field label={t("policies.columns.policyNumber")}>
                <Input
                  testID="policy-number-input"
                  value={policyNumber()}
                  class={inputCls}
                  onChange={(e: { value?: string; text?: string }) =>
                    policyNumber.set(String(e.value ?? e.text ?? ""))
                  }
                />
              </Field>
            </View>
          </View>
          <View class="flex-row gap-3">
            <View class="flex-1">
              <Field label={t("policies.form.startDate")}>
                <Input
                  value={startDate()}
                  class={inputCls}
                  onChange={(e: { value?: string; text?: string }) =>
                    startDate.set(String(e.value ?? e.text ?? ""))
                  }
                />
              </Field>
            </View>
            <View class="flex-1">
              <Field label={t("policies.form.endDate")}>
                <Input
                  value={endDate()}
                  class={inputCls}
                  onChange={(e: { value?: string; text?: string }) =>
                    endDate.set(String(e.value ?? e.text ?? ""))
                  }
                  placeholder={t("policies.form.endDatePlaceholder")}
                />
              </Field>
            </View>
          </View>
          <View class="flex-row gap-3">
            <View class="flex-1">
              <Field label={t("policies.columns.coverage")}>
                <MoneyInput cents={coverageCents} onCentsChange={(v) => coverageCents.set(v)} />
              </Field>
            </View>
            <View class="w-[140px]">
              <Field label={t("policies.form.coverageCurrency")}>
                <SingleSelect
                  name="policy-cov-currency"
                  value={coverageCurrency}
                  items={currencyItems()}
                  onChange={(v) => coverageCurrency.set(v)}
                />
              </Field>
            </View>
          </View>
          <Field label={t("policies.form.note")}>
            <Input
              value={note()}
              class={inputCls}
              onChange={(e: { value?: string; text?: string }) =>
                note.set(String(e.value ?? e.text ?? ""))
              }
            />
          </Field>
          <View class="flex-row justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card items-center justify-center`}
              onPress={() => formOpen.set(false)}
            >
              <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              testID="policy-save-btn"
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary items-center justify-center`}
              disabled={saving()}
              onPress={() => {
                void save();
              }}
            >
              <Text class="text-[12px] text-primary-foreground">{t("common.save")}</Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>

      <AppDialog
        name="policy-delete"
        open={() => deleting() !== null}
        onOpenChange={(next) => {
          if (!next) deleting.set(null);
        }}
      >
        <ModalCard testID="policy-delete-dialog-card" width={380} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">{t("common.delete")}</Text>
          <Text class="text-[13px] text-foreground">{t("policies.deleteConfirm")}</Text>
          <View class="flex-row justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card items-center justify-center`}
              onPress={() => deleting.set(null)}
            >
              <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] bg-destructive items-center justify-center`}
              disabled={saving()}
              onPress={() => {
                void remove();
              }}
            >
              <Text class="text-[12px] text-destructive-foreground">{t("common.delete")}</Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>

      <AppDialog
        name="insurers-manager"
        testID="insurers-manager-modal"
        open={insurersOpen}
        closeOnEscape={!insurerInlineActive()}
        onOpenChange={(next) => {
          if (!next) closeInsurersModal();
        }}
      >
        <ModalCard testID="insurers-manager-modal-card" width={540} maxHeight={620}>
          <View class="shrink-0 px-5 py-3 border-b border-border flex-row items-center justify-between gap-2">
            <View class="flex-row items-baseline gap-2 min-w-0">
              <Text class="text-[15px] font-semibold text-card-foreground whitespace-nowrap">
                {t("policies.manageInsurers")}
              </Text>
              <Text
                testID="insurers-manager-count"
                class="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap"
              >
                {t("insurers.countLabel", { n: formatCount(insurers().length) })}
              </Text>
            </View>
            <Button
              testID="insurers-manager-close-btn"
              accessibilityLabel={t("common.close")}
              class={`${touchControlHeight("h-7")} w-7 rounded-[6px] items-center justify-center hover:bg-accent shrink-0`}
              onPress={closeInsurersModal}
            >
              <Text class="text-[15px] text-muted-foreground">×</Text>
            </Button>
          </View>
          <InsurerManager
            embedded
            policyCounts={policyCountByInsurer()}
            onInlineActiveChange={(active) => insurerInlineActive.set(active)}
          />
        </ModalCard>
      </AppDialog>

      <PolicyDetailModal
        open={() => viewing() !== null}
        policy={viewing}
        stats={() => {
          const p = viewing();
          return p ? statsById().get(p.id) : undefined;
        }}
        onClose={() => viewing.set(null)}
      />

      <PolicyGuideModal
        open={guideOpen}
        onClose={() => guideOpen.set(false)}
        policies={policies}
        statsById={statsById}
      />
    </View>
  );
}
