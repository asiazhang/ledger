import { cleanup, computed, Scroll, signal, Text, View, type InputRef } from "nsh";
import { Button, Input } from "nsh/base";
import { t } from "nsh/i18n";
import { LedgerInsurer } from "../../api";
import { matchLabel } from "../../components";
import { useOverlay } from "../../components/useOverlay";
import { formatCount } from "../../money";
import { reportAppError } from "../../state/desktop";
import { insurers, refreshReferenceKinds } from "../../state/referenceStore";
import { touchControlHeight } from "../../state/responsive";
import { toastSuccess, toastWarning } from "../../state/toast";
import type { Insurer } from "../../types";

const inputCls =
  "h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground";

function insurerAvatarChar(name: string): string {
  const trimmed = name.trim();
  if (!trimmed) return "保";
  return Array.from(trimmed)[0]?.toUpperCase() ?? "保";
}

function hasDuplicateInsurerName(name: string, excludeId: string | null): boolean {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return false;
  return insurers().some(
    (item) => item.id !== excludeId && item.name.trim().toLowerCase() === normalized,
  );
}

export interface InsurerManagerProps {
  embedded?: boolean;
  policyCounts?: Map<string, number>;
  onInlineActiveChange?: (active: boolean) => void;
}

export function InsurerManager(props: InsurerManagerProps = {}) {
  const search = signal("");
  const createDraft = signal("");
  const editingId = signal<string | null>(null);
  const editDraft = signal("");
  const deletingId = signal<string | null>(null);
  const saving = signal(false);
  let editInputRef: InputRef | undefined;

  const inlineActive = computed(() => editingId() !== null || deletingId() !== null);

  const notifyInlineActive = () => {
    props.onInlineActiveChange?.(inlineActive());
  };

  const cancelInline = () => {
    editingId.set(null);
    editDraft.set("");
    deletingId.set(null);
    notifyInlineActive();
  };

  useOverlay(
    "insurer-inline",
    () => inlineActive(),
    () => {
      if (!inlineActive()) return false;
      cancelInline();
      return true;
    },
  );
  cleanup(() => {
    props.onInlineActiveChange?.(false);
  });

  const filtered = computed(() => {
    const q = search().trim();
    if (!q) return insurers();
    return insurers().filter((item) => matchLabel(q, item.name));
  });

  const createDuplicate = computed(() => hasDuplicateInsurerName(createDraft(), null));
  const editDuplicate = computed(() => {
    const id = editingId();
    return id ? hasDuplicateInsurerName(editDraft(), id) : false;
  });

  const policyCountFor = (id: string): number => props.policyCounts?.get(id) ?? 0;

  const canCreate = () => !saving() && createDraft().trim().length > 0 && !createDuplicate();

  const create = async () => {
    if (saving()) return;
    const trimmed = createDraft().trim();
    if (!trimmed) {
      toastWarning(t("insurers.msg.nameRequired"));
      return;
    }
    if (createDuplicate()) return;
    saving.set(true);
    try {
      await LedgerInsurer.createInsurer({ name: trimmed });
      await refreshReferenceKinds(["insurers"]);
      createDraft.set("");
      toastSuccess(t("insurers.msg.created"));
    } catch (err) {
      reportAppError(err);
    } finally {
      saving.set(false);
    }
  };

  const startEdit = (item: Insurer) => {
    deletingId.set(null);
    editingId.set(item.id);
    editDraft.set(item.name);
    notifyInlineActive();
    queueMicrotask(() => {
      if (editingId() === item.id) {
        editInputRef?.focus();
      }
    });
  };

  const saveEdit = async (target: Insurer) => {
    if (saving()) return;
    const trimmed = editDraft().trim();
    if (!trimmed) {
      toastWarning(t("insurers.msg.nameRequired"));
      return;
    }
    if (editDuplicate()) return;
    if (trimmed === target.name.trim()) {
      cancelInline();
      return;
    }
    saving.set(true);
    try {
      await LedgerInsurer.updateInsurer(target.id, { name: trimmed });
      await refreshReferenceKinds(["insurers"]);
      toastSuccess(t("insurers.msg.updated"));
      cancelInline();
    } catch (err) {
      reportAppError(err);
    } finally {
      saving.set(false);
    }
  };

  const startDelete = (item: Insurer) => {
    editingId.set(null);
    editDraft.set("");
    deletingId.set(item.id);
    notifyInlineActive();
  };

  const confirmDelete = async (target: Insurer) => {
    if (saving()) return;
    saving.set(true);
    try {
      await LedgerInsurer.deleteInsurer(target.id);
      await refreshReferenceKinds(["insurers"]);
      toastSuccess(t("insurers.msg.deleted"));
      cancelInline();
    } catch (err) {
      reportAppError(err);
    } finally {
      saving.set(false);
    }
  };

  return (
    <View
      testID="insurers-view"
      class={props.embedded ? "px-5 py-3.5 gap-3" : "flex-1 min-h-0 gap-3 pb-4"}
    >
      <View class="gap-1">
        <View class="flex-row items-center gap-2">
          <View class="flex-1 min-w-0">
            <Input
              testID="insurer-create-input"
              value={createDraft()}
              class={inputCls}
              placeholder={t("insurers.addPlaceholder")}
              onChange={(e: { value?: string; text?: string }) =>
                createDraft.set(String(e.value ?? e.text ?? ""))
              }
              onSubmit={() => {
                void create();
              }}
            />
          </View>
          <Button
            testID="insurer-create-btn"
            disabled={!canCreate()}
            class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 disabled:opacity-45 items-center justify-center shrink-0`}
            onPress={() => {
              void create();
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
              {t("insurers.addButton")}
            </Text>
          </Button>
        </View>
        <If when={createDuplicate()}>
          <Text testID="insurer-create-duplicate" class="text-[11px] text-warning px-0.5">
            {t("insurers.duplicateHint")}
          </Text>
        </If>
      </View>

      <If when={insurers().length > 0}>
        <View class="flex-row items-center gap-2">
          <View class="flex-1 min-w-0">
            <Input
              testID="insurer-search"
              value={search()}
              class={inputCls}
              onChange={(e: { value?: string; text?: string }) =>
                search.set(String(e.value ?? e.text ?? ""))
              }
              placeholder={t("insurers.searchPlaceholder")}
            />
          </View>
          <If when={search().trim().length > 0}>
            <Text class="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap shrink-0">
              {t("insurers.filteredCount", { n: formatCount(filtered().length) })}
            </Text>
            <Button
              testID="insurer-search-clear-btn"
              class={`${touchControlHeight("h-7")} px-2.5 rounded-[6px] border border-border bg-card hover:bg-accent items-center justify-center shrink-0`}
              onPress={() => search.set("")}
            >
              <Text class="text-[11px] text-foreground whitespace-nowrap">
                {t("insurers.clearSearch")}
              </Text>
            </Button>
          </If>
        </View>
      </If>

      <View class="rounded-[10px] border border-border bg-card overflow-hidden">
        <If
          when={filtered().length > 0}
          else={
            <View
              testID="insurer-empty-state"
              class="h-[180px] px-4 items-center justify-center gap-2.5"
            >
              <Text class="text-[13px] text-muted-foreground text-center">
                {insurers().length === 0 ? t("insurers.emptyGuide") : t("insurers.emptySearch")}
              </Text>
              <If when={insurers().length > 0 && search().trim().length > 0}>
                <Button
                  class={`${touchControlHeight("h-7")} px-3 rounded-[6px] border border-border bg-background hover:bg-accent items-center justify-center`}
                  onPress={() => search.set("")}
                >
                  <Text class="text-[12px] text-foreground">{t("insurers.clearSearch")}</Text>
                </Button>
              </If>
            </View>
          }
        >
          <Scroll class={props.embedded ? "max-h-[320px]" : "flex-1 min-h-[200px]"}>
            <View>
              <Each of={filtered()} key={(item) => item.id}>
                {(item, idx) => {
                  const isEditing = () => editingId() === item().id;
                  const isDeleting = () => deletingId() === item().id;
                  const count = () => policyCountFor(item().id);
                  const rowBorder = () =>
                    idx() < filtered().length - 1 ? "border-b border-border/50" : "";
                  const rowBg = () =>
                    isEditing()
                      ? "bg-primary/6"
                      : isDeleting()
                        ? "bg-destructive/6"
                        : "hover:bg-accent/40";
                  return (
                    <View
                      testID={`insurer-row-${item().id}`}
                      class={`px-3 py-2.5 min-h-[48px] justify-center ${rowBorder()} ${rowBg()}`}
                    >
                      <If
                        when={isEditing()}
                        else={
                          <If
                            when={isDeleting()}
                            else={
                              <View class="flex-row items-center gap-2.5">
                                <View class="w-7 h-7 rounded-[7px] bg-primary/10 border border-primary/20 items-center justify-center shrink-0">
                                  <Text class="text-[12px] font-semibold text-primary">
                                    {insurerAvatarChar(item().name)}
                                  </Text>
                                </View>
                                <View class="flex-1 min-w-0 flex-row items-center gap-2">
                                  <Text class="text-[13px] font-medium text-foreground truncate">
                                    {item().name}
                                  </Text>
                                  <View
                                    testID={`insurer-policy-count-${item().id}`}
                                    class={`rounded-full border px-2 h-5 items-center justify-center shrink-0 ${
                                      count() > 0
                                        ? "bg-info/12 border-info/25"
                                        : "bg-muted border-border"
                                    }`}
                                  >
                                    <Text
                                      class={`text-[10px] font-medium tabular-nums whitespace-nowrap ${
                                        count() > 0 ? "text-info" : "text-muted-foreground"
                                      }`}
                                    >
                                      {count() > 0
                                        ? t("insurers.policyCount", { n: formatCount(count()) })
                                        : t("insurers.policyCountUnused")}
                                    </Text>
                                  </View>
                                </View>
                                <View class="flex-row items-center gap-1 shrink-0">
                                  <Button
                                    testID={`insurer-edit-${item().id}`}
                                    class={`${touchControlHeight("h-7")} px-2.5 rounded-[5px] border border-border bg-background hover:bg-accent items-center justify-center`}
                                    onPress={() => startEdit(item())}
                                  >
                                    <Text class="text-[11px] text-foreground whitespace-nowrap">
                                      {t("common.edit")}
                                    </Text>
                                  </Button>
                                  <Button
                                    testID={`insurer-delete-${item().id}`}
                                    class={`${touchControlHeight("h-7")} px-2.5 rounded-[5px] border border-destructive/40 bg-destructive/10 hover:bg-destructive/15 items-center justify-center`}
                                    onPress={() => startDelete(item())}
                                  >
                                    <Text class="text-[11px] text-destructive whitespace-nowrap">
                                      {t("common.delete")}
                                    </Text>
                                  </Button>
                                </View>
                              </View>
                            }
                          >
                            <View class="flex-row items-center justify-between gap-2">
                              <Text class="flex-1 min-w-0 text-[12px] text-destructive leading-[16px]">
                                {count() > 0
                                  ? t("insurers.deleteConfirmWithPolicies", {
                                      n: formatCount(count()),
                                    })
                                  : t("insurers.deleteConfirmUnused", { name: item().name })}
                              </Text>
                              <View class="flex-row items-center gap-1 shrink-0">
                                <Button
                                  testID="insurer-delete-cancel-btn"
                                  class={`${touchControlHeight("h-7")} px-2.5 rounded-[5px] border border-border bg-background hover:bg-accent items-center justify-center`}
                                  onPress={cancelInline}
                                >
                                  <Text class="text-[11px] text-foreground whitespace-nowrap">
                                    {t("common.cancel")}
                                  </Text>
                                </Button>
                                <Button
                                  testID="insurer-delete-confirm-btn"
                                  disabled={saving()}
                                  class={`${touchControlHeight("h-7")} px-2.5 rounded-[5px] bg-destructive disabled:opacity-45 items-center justify-center`}
                                  onPress={() => {
                                    void confirmDelete(item());
                                  }}
                                >
                                  <Text class="text-[11px] font-medium text-destructive-foreground whitespace-nowrap">
                                    {t("insurers.confirmDeleteButton")}
                                  </Text>
                                </Button>
                              </View>
                            </View>
                          </If>
                        }
                      >
                        <View class="gap-1">
                          <View class="flex-row items-center gap-2">
                            <View class="flex-1 min-w-0">
                              <Input
                                ref={(el) => {
                                  editInputRef = el;
                                }}
                                testID="insurer-name-input"
                                value={editDraft()}
                                class={inputCls}
                                onChange={(e: { value?: string; text?: string }) =>
                                  editDraft.set(String(e.value ?? e.text ?? ""))
                                }
                                onSubmit={() => {
                                  void saveEdit(item());
                                }}
                              />
                            </View>
                            <Button
                              testID="insurer-edit-cancel-btn"
                              class={`${touchControlHeight("h-7")} px-2.5 rounded-[5px] border border-border bg-background hover:bg-accent items-center justify-center shrink-0`}
                              onPress={cancelInline}
                            >
                              <Text class="text-[11px] text-foreground whitespace-nowrap">
                                {t("common.cancel")}
                              </Text>
                            </Button>
                            <Button
                              testID="insurer-save-btn"
                              disabled={
                                saving() || editDraft().trim().length === 0 || editDuplicate()
                              }
                              class={`${touchControlHeight("h-7")} px-2.5 rounded-[5px] bg-primary disabled:opacity-45 items-center justify-center shrink-0`}
                              onPress={() => {
                                void saveEdit(item());
                              }}
                            >
                              <Text class="text-[11px] font-medium text-primary-foreground whitespace-nowrap">
                                {t("common.save")}
                              </Text>
                            </Button>
                          </View>
                          <If when={editDuplicate()}>
                            <Text
                              testID="insurer-edit-duplicate"
                              class="text-[11px] text-warning px-0.5"
                            >
                              {t("insurers.duplicateHint")}
                            </Text>
                          </If>
                        </View>
                      </If>
                    </View>
                  );
                }}
              </Each>
            </View>
          </Scroll>
        </If>
      </View>
    </View>
  );
}
