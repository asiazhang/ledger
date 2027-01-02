import { cleanup, computed, effect, Scroll, signal, Text, View } from "nsh";
import { Button, type DataTableColumn, type DataTableSort } from "nsh/base";
import { LedgerScheduled } from "../../api";
import {
  AppDialog,
  ModalCard,
  ScrollableDataTable,
  compareNullableNumber,
  compareNullableText,
  sortRows,
} from "../../components";
import { t } from "nsh/i18n";
import { formatAmount } from "../../money";
import { reportAppError } from "../../state/desktop";
import { currencyByCode } from "../../state/referenceStore";
import { isPhoneTier, touchControlHeight } from "../../state/responsive";
import { toastSuccess } from "../../state/toast";
import type { InstallmentPlan, ScheduledTransactionDetail } from "../../types";
import {
  canTogglePauseResume,
  splitInstallmentSchedule,
  statusBadgeClass,
  statusBadgeTextClass,
  statusLabel,
} from "./scheduledHelpers";

interface OccurrenceRow {
  id: string;
  scheduled_date: string;
  principal: string;
  interest: string;
  amount: string;
  status: string;
  actions: string;
}

interface SortableOccurrenceItem {
  occ: ScheduledTransactionDetail["occurrences"][number];
  principalCents: number | null;
  interestCents: number | null;
}

export function PlanDetailModal(props: {
  open: () => boolean;
  planId: () => string | null;
  onClose: () => void;
  onChanged: () => void;
}) {
  const detail = signal<ScheduledTransactionDetail | null>(null);
  const loading = signal(false);
  const acting = signal(false);
  const errorText = signal<string | null>(null);

  let mounted = true;
  let loadSeq = 0;
  cleanup(() => {
    mounted = false;
  });

  const load = async (id: string, seq = ++loadSeq) => {
    loading.set(true);
    errorText.set(null);
    try {
      const res = (await LedgerScheduled.getScheduledTransactionDetail(
        id,
      )) as ScheduledTransactionDetail;
      if (!mounted || seq !== loadSeq) return;
      detail.set(res);
    } catch (err) {
      if (!mounted || seq !== loadSeq) return;
      errorText.set(reportAppError(err));
    } finally {
      if (mounted && seq === loadSeq) loading.set(false);
    }
  };

  effect(() => {
    const open = props.open();
    const id = props.planId();
    const seq = ++loadSeq;
    queueMicrotask(() => {
      if (!mounted || seq !== loadSeq) return;
      if (!open || !id) {
        detail.set(null);
        return;
      }
      void load(id, seq);
    });
  });

  const executeOccurrence = async (occId: string) => {
    const id = props.planId();
    if (!id || acting()) return;
    acting.set(true);
    try {
      await LedgerScheduled.executeScheduledOccurrence({ occurrence_id: occId });
      toastSuccess(t("scheduled.msg.executed"));
      await load(id);
      props.onChanged();
    } catch (err) {
      errorText.set(reportAppError(err));
    } finally {
      acting.set(false);
    }
  };

  const expandOccurrences = async () => {
    const id = props.planId();
    if (!id || acting()) return;
    acting.set(true);
    try {
      await LedgerScheduled.expandScheduledOccurrences(id);
      toastSuccess(t("scheduled.msg.expanded"));
      await load(id);
      props.onChanged();
    } catch (err) {
      errorText.set(reportAppError(err));
    } finally {
      acting.set(false);
    }
  };

  const updateStatus = async (newStatus: "active" | "paused" | "cancelled") => {
    const id = props.planId();
    if (!id || acting()) return;
    acting.set(true);
    try {
      await LedgerScheduled.updateScheduledTransactionStatus({ id, new_status: newStatus });
      if (newStatus === "cancelled") {
        toastSuccess(t("scheduled.msg.statusUpdated"));
      }
      await load(id);
      props.onChanged();
    } catch (err) {
      errorText.set(reportAppError(err));
    } finally {
      acting.set(false);
    }
  };

  const installmentExt = (): InstallmentPlan | null => {
    const d = detail();
    if (!d || d.core.kind !== "installment") return null;
    const ext = d.extension as Partial<InstallmentPlan>;
    if (typeof ext.total_amount_cents !== "number" || typeof ext.total_occurrences !== "number") {
      return null;
    }
    return {
      scheduled_transaction_id: ext.scheduled_transaction_id ?? d.core.id,
      merchant_id: ext.merchant_id ?? null,
      total_amount_cents: ext.total_amount_cents,
      total_interest_cents: ext.total_interest_cents ?? 0,
      total_occurrences: ext.total_occurrences,
    };
  };

  const hasInstallmentInterest = () => (installmentExt()?.total_interest_cents ?? 0) > 0;

  const installmentSplit = () => {
    const ext = installmentExt();
    if (!ext || ext.total_interest_cents <= 0) return null;
    return splitInstallmentSchedule(
      ext.total_amount_cents,
      ext.total_interest_cents,
      ext.total_occurrences,
    );
  };

  const rows = (): OccurrenceRow[] => {
    const d = detail();
    if (!d) return [];
    const cur = currencyByCode(d.core.currency_code);
    return sortedOccurrences().map(({ occ: o, principalCents, interestCents }) => ({
      id: o.id,
      scheduled_date: o.scheduled_date,
      principal: principalCents !== null ? formatAmount(principalCents, cur) : "—",
      interest: interestCents !== null ? formatAmount(interestCents, cur) : "—",
      amount: formatAmount(o.amount_cents, cur),
      status: t(`scheduled.occurrenceStatus.${o.status}`),
      actions: "",
    }));
  };

  const tableSort = signal<DataTableSort | null>(null);
  const occurrenceItems = computed<SortableOccurrenceItem[]>(() => {
    const d = detail();
    if (!d) return [];
    const ext = installmentExt();
    const split = installmentSplit();
    return d.occurrences.map((occ, idx) => {
      const isLast = ext !== null && idx === d.occurrences.length - 1;
      return {
        occ,
        principalCents: split
          ? isLast
            ? split.lastPrincipalCents
            : split.perPrincipalCents
          : null,
        interestCents: split ? (isLast ? split.lastInterestCents : split.perInterestCents) : null,
      };
    });
  });

  const sortedOccurrences = computed(() =>
    sortRows(occurrenceItems(), tableSort(), {
      scheduled_date: (a, b, dir) =>
        compareNullableText(a.occ.scheduled_date, b.occ.scheduled_date, dir),
      principal: (a, b, dir) => compareNullableNumber(a.principalCents, b.principalCents, dir),
      interest: (a, b, dir) => compareNullableNumber(a.interestCents, b.interestCents, dir),
      amount: (a, b, dir) => compareNullableNumber(a.occ.amount_cents, b.occ.amount_cents, dir),
      status: (a, b, dir) =>
        compareNullableText(
          t(`scheduled.occurrenceStatus.${a.occ.status}`),
          t(`scheduled.occurrenceStatus.${b.occ.status}`),
          dir,
        ),
    }),
  );

  const columns = (): DataTableColumn[] => {
    const baseCols: DataTableColumn[] = [
      { key: "scheduled_date", title: t("scheduled.column.date"), width: 112, sortable: true },
    ];
    if (hasInstallmentInterest()) {
      baseCols.push(
        {
          key: "principal",
          title: t("scheduled.column.principal"),
          width: 96,
          align: "end",
          sortable: true,
        },
        {
          key: "interest",
          title: t("scheduled.column.interest"),
          width: 88,
          align: "end",
          sortable: true,
        },
      );
    }
    baseCols.push(
      {
        key: "amount",
        title: t("scheduled.column.amount"),
        width: 108,
        align: "end",
        sortable: true,
      },
      { key: "status", title: t("scheduled.column.status"), width: 100, sortable: true },
      {
        key: "actions",
        title: t("scheduled.column.actions"),
        width: 100,
        align: "end",
        renderCell: (cell) => {
          const raw = sortedOccurrences()[cell.row]?.occ;
          if (!raw || (raw.status !== "pending" && raw.status !== "failed")) {
            return (
              <View class="flex-1 flex-row items-center justify-end">
                <Text class="text-[11px] text-muted-foreground">—</Text>
              </View>
            );
          }
          return (
            <View class="flex-1 flex-row items-center justify-end">
              <Button
                testID={`scheduled-exec-occ-${raw.id}`}
                class="h-6 px-2 rounded-[5px] bg-primary hover:bg-primary/90 items-center justify-center"
                disabled={acting()}
                onPress={() => {
                  void executeOccurrence(raw.id);
                }}
              >
                <Text class="text-[11px] text-primary-foreground">
                  {t("scheduled.action.execute")}
                </Text>
              </Button>
            </View>
          );
        },
      },
    );
    return baseCols;
  };

  return (
    <AppDialog
      name="scheduled-plan-detail"
      testID="scheduled-plan-detail-modal"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) props.onClose();
      }}
    >
      <ModalCard testID="scheduled-plan-detail-modal-card" width={620}>
        <View class="shrink-0 px-5 pt-5 pb-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {detail()?.core.note ?? t("scheduled.detail.title")}
          </Text>
        </View>

        <Scroll
          testID="scheduled-plan-detail-scroll"
          class={isPhoneTier() ? "flex-1 min-h-0" : "min-h-0"}
        >
          <View class="px-5 gap-3">
            <If when={errorText() !== null}>
              <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 py-2">
                <Text class="text-[12px] text-destructive">{errorText()}</Text>
              </View>
            </If>
            <If when={loading()}>
              <Text class="text-[12px] text-muted-foreground">{t("common.loading")}</Text>
            </If>
            <If when={detail() !== null}>
              <View class="flex-row flex-wrap items-center gap-3 rounded-[8px] bg-muted/40 p-3">
                <View
                  class={`rounded-[5px] px-2 py-0.5 ${statusBadgeClass(detail()!.core.status)}`}
                >
                  <Text class={`text-[12px] ${statusBadgeTextClass(detail()!.core.status)}`}>
                    {statusLabel(detail()!.core.status)}
                  </Text>
                </View>
                <Text class="text-[12px] text-muted-foreground">
                  {t("scheduled.detail.completedSummary", {
                    count: detail()!.completed_occurrences,
                    amount: formatAmount(
                      detail()!.completed_amount_cents,
                      currencyByCode(detail()!.core.currency_code),
                    ),
                  })}
                </Text>
                <If when={hasInstallmentInterest()}>
                  <Text
                    testID="installment-detail-interest-summary"
                    class="text-[12px] text-muted-foreground tabular-nums"
                  >
                    {t("scheduled.detail.installmentSummary", {
                      total: formatAmount(
                        installmentExt()!.total_amount_cents,
                        currencyByCode(detail()!.core.currency_code),
                      ),
                      principal: formatAmount(
                        installmentExt()!.total_amount_cents -
                          installmentExt()!.total_interest_cents,
                        currencyByCode(detail()!.core.currency_code),
                      ),
                      interest: formatAmount(
                        installmentExt()!.total_interest_cents,
                        currencyByCode(detail()!.core.currency_code),
                      ),
                    })}
                  </Text>
                </If>
              </View>
              <View class="h-[280px]">
                <ScrollableDataTable
                  testID="scheduled-plan-detail-table"
                  columns={columns()}
                  data={rows()}
                  sort={tableSort()}
                  onSortChange={(e) => tableSort.set(e.sort)}
                  rowHeight={36}
                  headerHeight={32}
                  stripe
                  class="flex-1 min-h-0 h-full w-full"
                  classes={{
                    header: "bg-muted/60 border-b border-border/80",
                    headerCell: "text-[11px] font-medium text-muted-foreground px-2.5",
                    row: "border-b border-border/40",
                    rowOdd: "bg-muted/25",
                    rowHover: "bg-accent/50",
                    cell: "text-[12px] text-foreground px-2.5",
                  }}
                />
              </View>
            </If>
          </View>
        </Scroll>

        <View class="shrink-0 px-5 pt-3 pb-5 flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row flex-wrap items-center gap-2">
            <If when={detail() !== null && canTogglePauseResume(detail()!.core.status)}>
              <Button
                class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center`}
                disabled={acting()}
                onPress={() => {
                  const next = detail()!.core.status === "active" ? "paused" : "active";
                  void updateStatus(next);
                }}
              >
                <Text class="text-[12px] text-foreground">
                  {detail()?.core.status === "active"
                    ? t("scheduled.action.pause")
                    : t("scheduled.action.resume")}
                </Text>
              </Button>
            </If>
            <If when={detail()?.core.status === "active"}>
              <Button
                class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center`}
                disabled={acting()}
                onPress={() => {
                  void expandOccurrences();
                }}
              >
                <Text class="text-[12px] text-foreground">{t("scheduled.action.expand")}</Text>
              </Button>
            </If>
          </View>
          <Button
            class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center`}
            onPress={props.onClose}
          >
            <Text class="text-[12px] text-foreground">{t("common.close")}</Text>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}
