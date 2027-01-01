import { computed, signal, Text, View } from "nsh";
import { Button, Input, type DataTableColumn } from "nsh/base";
import { LedgerInsurer } from "../../api";
import { AppDialog, Field, ModalCard, ScrollableDataTable, matchLabel } from "../../components";
import { t } from "nsh/i18n";
import { reportAppError } from "../../state/desktop";
import { touchControlHeight } from "../../state/responsive";
import { insurers, refreshReferenceKinds } from "../../state/referenceStore";
import { toastSuccess, toastWarning } from "../../state/toast";
import type { Insurer } from "../../types";

interface InsurerRow {
  id: string;
  name: string;
  actions: string;
}

export function InsurerManager(props: { embedded?: boolean } = {}) {
  const search = signal("");
  const dialogOpen = signal(false);
  const editing = signal<Insurer | null>(null);
  const nameDraft = signal("");
  const saving = signal(false);
  const deleting = signal<Insurer | null>(null);

  const filtered = computed(() => {
    const q = search().trim();
    if (!q) return insurers();
    return insurers().filter((item) => matchLabel(q, item.name));
  });

  const rows = (): InsurerRow[] =>
    filtered().map((item) => ({
      id: item.id,
      name: item.name,
      actions: "",
    }));

  const openCreate = () => {
    editing.set(null);
    nameDraft.set("");
    dialogOpen.set(true);
  };

  const openEdit = (item: Insurer) => {
    editing.set(item);
    nameDraft.set(item.name);
    dialogOpen.set(true);
  };

  const save = async () => {
    if (saving()) return;
    const trimmed = nameDraft().trim();
    if (!trimmed) {
      toastWarning(t("insurers.msg.nameRequired"));
      return;
    }
    saving.set(true);
    try {
      const target = editing();
      if (target) {
        await LedgerInsurer.updateInsurer(target.id, { name: trimmed });
        toastSuccess(t("insurers.msg.updated"));
      } else {
        await LedgerInsurer.createInsurer({ name: trimmed });
        toastSuccess(t("insurers.msg.created"));
      }
      await refreshReferenceKinds(["insurers"]);
      dialogOpen.set(false);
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
      await LedgerInsurer.deleteInsurer(target.id);
      await refreshReferenceKinds(["insurers"]);
      toastSuccess(t("insurers.msg.deleted"));
      deleting.set(null);
    } catch (err) {
      reportAppError(err);
    } finally {
      saving.set(false);
    }
  };

  const columns = (): DataTableColumn[] => [
    { key: "name", title: t("insurers.columns.name"), width: 320 },
    {
      key: "actions",
      title: t("insurers.columns.actions"),
      width: 150,
      renderCell: (cell) => {
        const raw = filtered()[cell.row];
        if (!raw) return <View />;
        return (
          <View class="flex-1 flex-row items-center gap-1">
            <Button
              class="h-6 px-2 rounded-[5px] border border-border bg-card hover:bg-accent items-center justify-center"
              onPress={() => openEdit(raw)}
            >
              <Text class="text-[11px] text-foreground">{t("common.edit")}</Text>
            </Button>
            <Button
              class="h-6 px-2 rounded-[5px] border border-destructive/40 bg-destructive/10 items-center justify-center"
              onPress={() => deleting.set(raw)}
            >
              <Text class="text-[11px] text-destructive">{t("common.delete")}</Text>
            </Button>
          </View>
        );
      },
    },
  ];

  return (
    <View
      testID="insurers-view"
      class={props.embedded ? "h-[360px] min-h-0 gap-3" : "flex-1 min-h-0 gap-3 pb-4"}
    >
      <View class="flex-row items-center justify-between gap-2">
        <View class="w-[240px]">
          <Input
            testID="insurer-search"
            value={search()}
            class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
            onChange={(e: { value?: string; text?: string }) =>
              search.set(String(e.value ?? e.text ?? ""))
            }
            placeholder={t("insurers.searchPlaceholder")}
          />
        </View>
        <Button
          testID="insurer-create-btn"
          class="h-8 px-3.5 rounded-[6px] bg-primary hover:bg-primary/90 items-center justify-center"
          onPress={openCreate}
        >
          <Text class="text-[12px] font-medium text-primary-foreground">
            {t("insurers.newButton")}
          </Text>
        </Button>
      </View>

      <View class="flex-1 min-h-[200px] rounded-[12px] border border-border bg-card overflow-hidden">
        <ScrollableDataTable
          columns={columns()}
          data={rows()}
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
          empty={
            <View class="py-10 items-center justify-center">
              <Text class="text-[13px] text-muted-foreground">{t("insurers.emptyGuide")}</Text>
            </View>
          }
        />
      </View>

      <AppDialog
        name="insurer-edit"
        testID="insurer-edit-dialog"
        open={dialogOpen}
        onOpenChange={(next) => dialogOpen.set(next)}
      >
        <ModalCard testID="insurer-edit-dialog-card" width={400} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {editing() ? t("insurers.editTitle") : t("insurers.createTitle")}
          </Text>
          <Field label={t("insurers.columns.name")}>
            <Input
              testID="insurer-name-input"
              value={nameDraft()}
              class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
              onChange={(e: { value?: string; text?: string }) =>
                nameDraft.set(String(e.value ?? e.text ?? ""))
              }
            />
          </Field>
          <View class="flex-row justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-card items-center justify-center`}
              onPress={() => dialogOpen.set(false)}
            >
              <Text class="text-[12px] text-foreground">{t("common.cancel")}</Text>
            </Button>
            <Button
              testID="insurer-save-btn"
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
        name="insurer-delete"
        open={() => deleting() !== null}
        onOpenChange={(next) => {
          if (!next) deleting.set(null);
        }}
      >
        <ModalCard testID="insurer-delete-dialog-card" width={380} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">{t("common.delete")}</Text>
          <Text class="text-[13px] text-foreground">{t("insurers.deleteConfirm")}</Text>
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
    </View>
  );
}
