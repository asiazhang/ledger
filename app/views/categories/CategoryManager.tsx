import { cleanup, computed, effect, keymap, platform, signal, Text, View } from "nsh";
import { Button, Input, Tab, Tabs, Tree, type TreeEntry, type TreeItem } from "nsh/base";
import { LedgerCategories } from "../../api";
import {
  ActionIcon,
  AppDialog,
  Field,
  ModalCard,
  PinyinCombobox,
  matchLabel,
} from "../../components";
import { t } from "nsh/i18n";
import type { Category, CategoryKind } from "../../types";
import { hasOpenOverlay, openOverlayNames } from "../../overlayRegistry";
import { buildCategoryTreeNodes, findDuplicateSiblingCategory } from "../../state/coreDomain";
import { reportAppError } from "../../state/desktop";
import { categories, refreshReferenceKinds } from "../../state/referenceStore";
import { showShortcutHints, touchControlHeight } from "../../state/responsive";
import { currentRoute } from "../../state/router";
import { tabShortcutHint } from "../../state/shortcuts";
import { toastError, toastSuccess, toastWarning } from "../../state/toast";

function CategoryEditDialog(props: {
  open: () => boolean;
  category: () => Category | null;
  onClose: () => void;
}) {
  const nameDraft = signal("");
  const parentDraft = signal<string | null>(null);
  const saving = signal(false);
  const errorText = signal<string | null>(null);
  let mounted = true;
  cleanup(() => {
    mounted = false;
  });

  let lastCategoryId: string | null = null;

  const syncFromProp = (cat: Category | null) => {
    const id = cat?.id ?? null;
    if (id !== lastCategoryId) {
      lastCategoryId = id;
      queueMicrotask(() => {
        if (!mounted || lastCategoryId !== id) return;
        nameDraft.set(cat?.name ?? "");
        parentDraft.set(cat?.parent_id ?? null);
        errorText.set(null);
      });
    }
  };

  effect(() => {
    if (!props.open()) {
      lastCategoryId = null;
      return;
    }
    syncFromProp(props.category());
  });

  const parentItems = () => {
    const cat = props.category();
    if (!cat) return [];
    const hasChildren = categories().some((c) => !c.is_deleted && c.parent_id === cat.id);
    if (hasChildren) return [];
    return categories()
      .filter(
        (c) => !c.is_deleted && c.kind === cat.kind && c.parent_id === null && c.id !== cat.id,
      )
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((c) => ({ value: c.id, title: c.name }));
  };

  const save = async () => {
    const cat = props.category();
    if (!cat || saving()) return;
    const trimmed = nameDraft().trim();
    if (!trimmed) {
      toastWarning(t("settings.categories.msg.nameRequired"));
      return;
    }
    const duplicate = findDuplicateSiblingCategory(
      categories(),
      cat.kind,
      parentDraft(),
      trimmed,
      cat.id,
    );
    if (duplicate) {
      errorText.set(`同级已存在同名分类“${duplicate.name}”，请换一个名称。`);
      return;
    }
    saving.set(true);
    errorText.set(null);
    try {
      await LedgerCategories.updateCategory(cat.id, {
        name: trimmed,
        icon: cat.icon ?? null,
        parent_id: parentDraft(),
      });
      await refreshReferenceKinds(["categories"]);
      toastSuccess(t("settings.categories.msg.updated"));
      lastCategoryId = null;
      props.onClose();
    } catch (err) {
      const msg = reportAppError(err);
      errorText.set(t("settings.categories.msg.updateFailed", { msg }));
    } finally {
      saving.set(false);
    }
  };

  return (
    <AppDialog
      name="category-edit"
      testID="category-edit-dialog"
      open={props.open}
      onOpenChange={(next) => {
        if (!next) {
          lastCategoryId = null;
          props.onClose();
        }
      }}
    >
      <ModalCard testID="category-edit-dialog-card" width={400} contentClass="p-5 gap-3">
        <Text class="text-[15px] font-semibold text-card-foreground">
          {t("settings.categories.editModal.title")}
        </Text>

        <Field label={t("settings.categories.form.name")} required>
          <Input
            testID="category-edit-name"
            value={nameDraft()}
            placeholder={t("settings.categories.form.namePlaceholder")}
            class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
            onChange={(e: { value?: string; text?: string }) => {
              nameDraft.set(String(e.value ?? e.text ?? ""));
            }}
            onSubmit={() => {
              void save();
            }}
          />
        </Field>

        <Field label={t("settings.categories.form.parent")}>
          <PinyinCombobox
            name="category-edit-parent"
            items={parentItems()}
            value={parentDraft}
            onChange={(v) => {
              parentDraft.set(v);
            }}
            placeholder={t("settings.categories.form.parentNone")}
          />
        </Field>

        <If when={errorText() !== null}>
          <View class="rounded-[8px] border border-destructive/40 bg-destructive/10 px-3 py-2">
            <Text class="text-[12px] text-destructive">{errorText() ?? ""}</Text>
          </View>
        </If>

        <View class="flex-row items-center justify-end gap-2 pt-1">
          <Button
            class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
            onPress={() => {
              lastCategoryId = null;
              props.onClose();
            }}
          >
            <Text class="text-[12px] text-secondary-foreground">
              {t("transactions.deleteDialog.cancel")}
            </Text>
          </Button>
          <Button
            testID="category-edit-save"
            disabled={saving()}
            class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-primary items-center justify-center disabled:opacity-50`}
            onPress={() => {
              void save();
            }}
          >
            <Text class="text-[12px] font-medium text-primary-foreground">
              {t("settings.categories.form.save")}
            </Text>
          </Button>
        </View>
      </ModalCard>
    </AppDialog>
  );
}

export interface CategoryManagerPanelProps {
  overlayName?: string;
  open?: () => boolean;
}

export function CategoryManagerPanel(props: CategoryManagerPanelProps = {}) {
  const activeKind = signal<CategoryKind>("expense");
  const newName = signal("");
  const newParentId = signal<string | null>(null);
  const searchTerm = signal("");
  const adding = signal(false);
  const editingCategory = signal<Category | null>(null);
  const deletingTarget = signal<Category | null>(null);
  const collapsedIds = signal<Set<string>>(new Set());
  const categoryTabs: readonly CategoryKind[] = ["expense", "income"];

  effect(() => {
    if (!platform.desktop || (props.open && !props.open())) return;
    const unbinds = categoryTabs.map((target, idx) =>
      keymap.bind(
        `alt+${idx + 1}`,
        () => {
          if (props.overlayName) {
            const stack = openOverlayNames();
            if (stack[stack.length - 1] !== props.overlayName) return;
          } else if (currentRoute().name !== "settings" || hasOpenOverlay()) {
            return;
          }
          activeKind.set(target);
          newParentId.set(null);
        },
        { overFocused: true, when: "always" },
      ),
    );
    return () => {
      for (const unbind of unbinds) unbind();
    };
  });

  const isDialog = Boolean(props.overlayName);

  const rootItems = computed(() =>
    categories()
      .filter((c) => !c.is_deleted && c.kind === activeKind() && c.parent_id === null)
      .sort((a, b) => a.sort_order - b.sort_order)
      .map((c) => ({ value: c.id, title: c.name })),
  );

  const treeNodes = computed(() => {
    const nodes = buildCategoryTreeNodes(categories(), activeKind());
    const q = searchTerm().trim();
    if (!q) return nodes;
    return nodes
      .map((node) => {
        const rootMatch = matchLabel(q, node.category.name);
        const matchedChildren = node.children.filter((ch) => matchLabel(q, ch.name));
        if (!rootMatch && matchedChildren.length === 0) return null;
        return {
          category: node.category,
          children: rootMatch ? node.children : matchedChildren,
        };
      })
      .filter((n): n is NonNullable<typeof n> => n !== null);
  });

  const isSearching = computed(() => searchTerm().trim().length > 0);

  const counts = computed(() => {
    const all = buildCategoryTreeNodes(categories(), activeKind());
    let childTotal = 0;
    for (const node of all) childTotal += node.children.length;
    return { roots: all.length, children: childTotal };
  });

  const rowMetaById = computed(() => {
    const map = new Map<
      string,
      { cat: Category; idx: number; totalSibs: number; childCount: number }
    >();
    const nodes = treeNodes();
    nodes.forEach((node, idx) => {
      map.set(node.category.id, {
        cat: node.category,
        idx,
        totalSibs: nodes.length,
        childCount: node.children.length,
      });
      node.children.forEach((child, cIdx) => {
        map.set(child.id, {
          cat: child,
          idx: cIdx,
          totalSibs: node.children.length,
          childCount: 0,
        });
      });
    });
    return map;
  });

  const treeItems = computed<TreeItem[]>(() =>
    treeNodes().map((node) => ({
      id: node.category.id,
      label: node.category.name,
      children:
        node.children.length > 0
          ? node.children.map((ch) => ({
              id: ch.id,
              label: ch.name,
            }))
          : undefined,
    })),
  );

  const folderIds = computed(() =>
    treeNodes()
      .filter((n) => n.children.length > 0)
      .map((n) => n.category.id),
  );

  const expandedIds = computed(() =>
    isSearching() ? folderIds() : folderIds().filter((id) => !collapsedIds().has(id)),
  );

  const allExpanded = computed(() => {
    const ids = folderIds();
    return ids.length > 0 && ids.every((id) => !collapsedIds().has(id));
  });

  const toggleAllExpand = () => {
    const ids = folderIds();
    if (ids.length === 0) return;
    const next = new Set(collapsedIds());
    if (allExpanded()) {
      for (const id of ids) next.add(id);
    } else {
      for (const id of ids) next.delete(id);
    }
    collapsedIds.set(next);
  };

  const handleExpandedChange = (nextExpanded: string[]) => {
    if (isSearching()) return;
    const expandedSet = new Set(nextExpanded);
    const next = new Set(collapsedIds());
    for (const id of folderIds()) {
      if (expandedSet.has(id)) next.delete(id);
      else next.add(id);
    }
    collapsedIds.set(next);
  };

  const addCategory = async () => {
    if (adding()) return;
    const trimmed = newName().trim();
    if (!trimmed) {
      toastWarning(t("settings.categories.msg.nameRequired"));
      return;
    }
    const parentId = newParentId();
    const dup = findDuplicateSiblingCategory(categories(), activeKind(), parentId, trimmed);
    if (dup) {
      toastWarning(`同级已存在同名分类“${dup.name}”`);
      return;
    }
    adding.set(true);
    try {
      await LedgerCategories.createCategory({
        name: trimmed,
        kind: activeKind(),
        parent_id: parentId,
        icon: null,
      });
      await refreshReferenceKinds(["categories"]);
      newName.set("");
      newParentId.set(null);
      toastSuccess(t("settings.categories.msg.added"));
    } catch (err) {
      toastError(t("settings.categories.msg.addFailed", { msg: reportAppError(err) }));
    } finally {
      adding.set(false);
    }
  };

  const moveCategory = async (cat: Category, dir: -1 | 1) => {
    const siblings = categories()
      .filter((c) => !c.is_deleted && c.kind === cat.kind && c.parent_id === cat.parent_id)
      .sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, "zh"));
    const idx = siblings.findIndex((c) => c.id === cat.id);
    const target = idx + dir;
    if (idx === -1 || target < 0 || target >= siblings.length) return;
    const copy = [...siblings];
    const [moved] = copy.splice(idx, 1);
    copy.splice(target, 0, moved);
    try {
      await LedgerCategories.reorderCategories(copy.map((c, i) => ({ id: c.id, sort_order: i })));
      await refreshReferenceKinds(["categories"]);
    } catch (err) {
      toastError(t("settings.categories.msg.sortFailed", { msg: reportAppError(err) }));
    }
  };

  const confirmDelete = async () => {
    const target = deletingTarget();
    if (!target) return;
    try {
      await LedgerCategories.deleteCategory(target.id);
      await refreshReferenceKinds(["categories"]);
      deletingTarget.set(null);
      toastSuccess(t("settings.categories.msg.deleted"));
    } catch (err) {
      toastError(t("settings.categories.msg.deleteFailed", { msg: reportAppError(err) }));
    }
  };

  const renderTreeItem = (entry: TreeEntry) => {
    const meta = () => rowMetaById().get(entry.id);
    const isChild = entry.depth > 0;
    const showReorder = () => {
      const m = meta();
      return !isSearching() && m !== undefined && m.totalSibs > 1;
    };
    return (
      <View
        testID={`category-row-${entry.id}`}
        class={`flex-row items-center justify-between gap-2 h-9 pr-2 min-w-0 ${
          isChild ? "pl-8" : "px-2"
        }`}
      >
        <View
          class={`flex-row items-center gap-2 min-w-0 flex-1 h-full ${
            isChild ? "border-l border-border/80 pl-3" : ""
          }`}
        >
          <If when={!isChild}>
            <If when={entry.folder} else={<View class="w-4 h-4 shrink-0" />}>
              <View class="w-4 h-4 items-center justify-center shrink-0 transition-transform duration-150 group-aria-expanded:rotate-90">
                <ActionIcon name="chevron-right" tone="muted" size={13} />
              </View>
            </If>
          </If>
          <Text
            class={`text-[13px] truncate ${
              isChild ? "text-foreground/95" : "font-medium text-foreground"
            }`}
          >
            {() => meta()?.cat.name ?? entry.label}
          </Text>
          <If when={!isChild && (meta()?.childCount ?? 0) > 0}>
            <View class="rounded-full bg-muted/80 px-1.5 py-0.5 shrink-0">
              <Text class="text-[10px] text-muted-foreground tabular-nums">
                {() => String(meta()?.childCount ?? 0)}
              </Text>
            </View>
          </If>
        </View>
        <View class="flex-row items-center gap-0.5 shrink-0">
          <If when={showReorder()}>
            <Button
              accessibilityLabel="上移"
              disabled={(meta()?.idx ?? 0) <= 0}
              class="w-6 h-6 rounded-[5px] hover:bg-accent disabled:opacity-25 items-center justify-center"
              onPress={() => {
                const cat = meta()?.cat;
                if (cat) void moveCategory(cat, -1);
              }}
            >
              <Text class="text-[12px] text-muted-foreground">↑</Text>
            </Button>
            <Button
              accessibilityLabel="下移"
              disabled={(meta()?.idx ?? 0) >= (meta()?.totalSibs ?? 1) - 1}
              class="w-6 h-6 rounded-[5px] hover:bg-accent disabled:opacity-25 items-center justify-center"
              onPress={() => {
                const cat = meta()?.cat;
                if (cat) void moveCategory(cat, 1);
              }}
            >
              <Text class="text-[12px] text-muted-foreground">↓</Text>
            </Button>
          </If>
          <Button
            testID={`category-edit-btn-${entry.id}`}
            class="h-6 px-2 rounded-[5px] hover:bg-accent items-center justify-center"
            onPress={() => {
              const cat = meta()?.cat;
              if (cat) editingCategory.set(cat);
            }}
          >
            <Text class="text-[11px] text-muted-foreground hover:text-foreground whitespace-nowrap">
              {t("settings.categories.tree.edit")}
            </Text>
          </Button>
          <Button
            testID={`category-delete-btn-${entry.id}`}
            class="h-6 px-2 rounded-[5px] hover:bg-destructive/12 items-center justify-center"
            onPress={() => {
              const cat = meta()?.cat;
              if (cat) deletingTarget.set(cat);
            }}
          >
            <Text class="text-[11px] text-muted-foreground hover:text-destructive whitespace-nowrap">
              {t("settings.categories.tree.delete")}
            </Text>
          </Button>
        </View>
      </View>
    );
  };

  return (
    <View testID="category-manager" class={isDialog ? "gap-3" : "flex-1 min-h-0 gap-3"}>
      <Tabs
        orientation="horizontal"
        accessibilityLabel={t("settings.tabs.categories")}
        class="flex-row items-center gap-1 border-b border-border"
        indicatorClass="bottom-0 h-[2px] rounded-full bg-primary"
      >
        {categoryTabs.map((k, idx) => {
          const hint = () => tabShortcutHint(2, idx);
          return (
            <Tab
              testID={`category-tab-${k}`}
              selected={activeKind() === k}
              class={`h-8 px-2.5 rounded-t-[6px] flex-row items-center justify-center gap-1.5 ${
                activeKind() === k ? "" : "hover:bg-accent/60"
              }`}
              onPress={() => {
                activeKind.set(k);
                newParentId.set(null);
              }}
            >
              <View class="flex-row items-baseline gap-1.5">
                <Text
                  class={`text-[12px] whitespace-nowrap ${
                    activeKind() === k ? "font-semibold text-primary" : "text-muted-foreground"
                  }`}
                >
                  {k === "expense"
                    ? t("settings.categories.kindExpense")
                    : t("settings.categories.kindIncome")}
                </Text>
                <If when={showShortcutHints() && hint() !== null}>
                  <Text
                    class={`text-[10px] whitespace-nowrap ${
                      activeKind() === k ? "text-primary/75" : "text-muted-foreground/70"
                    }`}
                  >
                    {hint()}
                  </Text>
                </If>
              </View>
            </Tab>
          );
        })}
      </Tabs>

      <View class="rounded-[10px] border border-border bg-card p-3 flex-row flex-wrap items-end gap-2.5">
        <View class="flex-1 min-w-[140px]">
          <Field label={t("settings.categories.form.name")}>
            <Input
              testID="category-add-name"
              value={newName()}
              placeholder={t("settings.categories.form.namePlaceholder")}
              class="h-8 rounded-[6px] border border-border/80 bg-background px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground"
              onChange={(e: { value?: string; text?: string }) => {
                newName.set(String(e.value ?? e.text ?? ""));
              }}
              onSubmit={() => {
                void addCategory();
              }}
            />
          </Field>
        </View>
        <View class="flex-1 min-w-[140px]">
          <Field label={t("settings.categories.form.parent")}>
            <PinyinCombobox
              name="category-add-parent"
              items={rootItems()}
              value={newParentId}
              onChange={(v) => {
                newParentId.set(v);
              }}
              placeholder={t("settings.categories.form.parentNone")}
            />
          </Field>
        </View>
        <Button
          testID="category-add-submit"
          disabled={adding()}
          class="h-8 px-3.5 rounded-[6px] bg-primary flex-row items-center justify-center gap-1.5 disabled:opacity-50 shrink-0"
          onPress={() => {
            void addCategory();
          }}
        >
          <ActionIcon name="plus" tone="onPrimary" size={13} />
          <Text class="text-[12px] font-medium text-primary-foreground whitespace-nowrap">
            {t("settings.categories.form.add")}
          </Text>
        </Button>
      </View>

      <View class="flex-row flex-wrap items-center justify-between gap-2 min-w-0">
        <View class="h-8 flex-1 min-w-[160px] max-w-[280px] rounded-[6px] border border-border/80 bg-card px-2.5 flex-row items-center gap-1.5">
          <ActionIcon name="search" tone="muted" size={13} />
          <Input
            testID="category-search-input"
            value={searchTerm()}
            placeholder={t("settings.categories.tree.searchPlaceholder")}
            class="flex-1 min-w-0 h-full bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground"
            onChange={(e: { value?: string; text?: string }) => {
              searchTerm.set(String(e.value ?? e.text ?? ""));
            }}
          />
          <If when={isSearching()}>
            <Button
              testID="category-search-clear"
              accessibilityLabel="清空搜索"
              class="w-5 h-5 rounded hover:bg-accent items-center justify-center shrink-0"
              onPress={() => {
                searchTerm.set("");
              }}
            >
              <ActionIcon name="x" tone="muted" size={12} />
            </Button>
          </If>
        </View>
        <View class="flex-row items-center gap-2 shrink-0">
          <Text class="text-[11px] text-muted-foreground tabular-nums whitespace-nowrap">
            {() => `一级 ${counts().roots} · 二级 ${counts().children}`}
          </Text>
          <If when={!isSearching() && folderIds().length > 0}>
            <Button
              testID="category-toggle-all-expand"
              class="h-7 px-2 rounded-[5px] border border-border bg-card hover:bg-accent items-center justify-center"
              onPress={toggleAllExpand}
            >
              <Text class="text-[11px] text-muted-foreground whitespace-nowrap">
                {() => (allExpanded() ? "全部收起" : "全部展开")}
              </Text>
            </Button>
          </If>
        </View>
      </View>

      <View
        class={`rounded-[10px] border border-border bg-card overflow-hidden ${
          isDialog ? "h-[360px]" : "flex-1 min-h-[240px] mb-4"
        }`}
      >
        <Tree
          testID="category-tree"
          accessibilityLabel={t("settings.tabs.categories")}
          class="flex-1 min-h-0"
          listClass="p-2 gap-0.5"
          itemClass="group rounded-[6px] hover:bg-accent/45 selected:bg-accent/70 focus-visible:outline-2 focus-visible:outline-ring/70"
          items={treeItems()}
          expanded={expandedIds()}
          onExpandedChange={(e) => {
            handleExpandedChange(e.expanded);
          }}
          onAction={(e) => {
            const cat = rowMetaById().get(e.id)?.cat;
            if (cat) editingCategory.set(cat);
          }}
          reveal
          renderItem={renderTreeItem}
          empty={
            <View class="py-10 items-center justify-center">
              <Text class="text-[12px] text-muted-foreground">
                {isSearching() ? t("settings.categories.tree.searchEmpty") : "暂无分类"}
              </Text>
            </View>
          }
        />
      </View>

      <CategoryEditDialog
        open={() => editingCategory() !== null}
        category={editingCategory}
        onClose={() => {
          editingCategory.set(null);
        }}
      />

      <AppDialog
        name="category-delete-confirm"
        testID="category-delete-dialog"
        open={() => deletingTarget() !== null}
        onOpenChange={(next) => {
          if (!next) deletingTarget.set(null);
        }}
      >
        <ModalCard testID="category-delete-dialog-card" width={380} contentClass="p-5 gap-3">
          <Text class="text-[15px] font-semibold text-card-foreground">
            {t("settings.categories.tree.delete")}
          </Text>
          <Text class="text-[13px] text-foreground">
            {t("settings.categories.tree.deleteConfirm")}（{deletingTarget()?.name ?? ""}）
          </Text>
          <View class="flex-row items-center justify-end gap-2 pt-1">
            <Button
              class={`${touchControlHeight("h-8")} px-3 rounded-[6px] border border-border bg-secondary items-center justify-center hover:bg-accent`}
              onPress={() => {
                deletingTarget.set(null);
              }}
            >
              <Text class="text-[12px] text-secondary-foreground">
                {t("transactions.deleteDialog.cancel")}
              </Text>
            </Button>
            <Button
              testID="category-delete-confirm-btn"
              class={`${touchControlHeight("h-8")} px-3.5 rounded-[6px] bg-destructive items-center justify-center`}
              onPress={() => {
                void confirmDelete();
              }}
            >
              <Text class="text-[12px] font-medium text-destructive-foreground">
                {t("settings.categories.tree.delete")}
              </Text>
            </Button>
          </View>
        </ModalCard>
      </AppDialog>
    </View>
  );
}

export function CategoryManagerDialog(props: {
  open: () => boolean;
  onOpenChange: (open: boolean) => void;
}) {
  return (
    <AppDialog
      name="category-manager"
      testID="category-manager-dialog"
      open={props.open}
      onOpenChange={props.onOpenChange}
    >
      <ModalCard testID="category-manager-dialog-card" width={680} contentClass="p-5 gap-3">
        <View class="flex-row items-start justify-between gap-2">
          <View class="gap-0.5 min-w-0">
            <Text class="text-[16px] font-semibold text-card-foreground">分类管理</Text>
            <Text class="text-[12px] text-muted-foreground">
              同级同名会提示拦截；改名不影响历史交易归属。
            </Text>
          </View>
          <Button
            accessibilityLabel="关闭"
            class="w-7 h-7 rounded-[6px] items-center justify-center hover:bg-accent shrink-0"
            onPress={() => {
              props.onOpenChange(false);
            }}
          >
            <ActionIcon name="x" tone="muted" size={15} />
          </Button>
        </View>
        <CategoryManagerPanel overlayName="dialog:category-manager" open={props.open} />
      </ModalCard>
    </AppDialog>
  );
}
