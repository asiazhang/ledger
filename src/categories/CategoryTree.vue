<script setup lang="ts">
import { errorMessage } from "@ledger/utils/errors";
import { computed, h, ref, type VNode } from "vue";
import { NButton, NIcon, NInput, NSpace, NText, NTree, useMessage } from "naive-ui";
import type { TreeOption, TreeDropInfo } from "naive-ui";
import AppPopconfirm from "@ledger/ui-kit/AppPopconfirm.vue";
import { api } from "@ledger/api";
import { useReferenceStore } from "@/stores/reference";
import { useWindowTier } from "@ledger/window-tier";
import { getIconComponent } from "@ledger/utils/icon";
import { buildCategoryTree } from "@ledger/utils/category-tree";
import { matchLabel } from "@ledger/utils/pinyin-filter";
import { t } from "@ledger/i18n";
import type { Category, CategoryKind } from "@ledger/types";

const props = defineProps<{ kind: CategoryKind }>();
const emit = defineEmits<{ edit: [cat: Category] }>();

const reference = useReferenceStore();
const message = useMessage();

const windowTier = useWindowTier();
const isMobileTier = computed(() => windowTier.value === "mobile");

interface TreeCategoryNode extends TreeOption {
  category: Category;
}

const treeData = computed<TreeCategoryNode[]>(
  () =>
    buildCategoryTree(reference.categories, {
      kind: props.kind,
      sort: true,
    }) as unknown as TreeCategoryNode[],
);

const searchTerm = ref("");
const trimmedSearch = computed(() => searchTerm.value.trim());

function treeNodeFilter(pattern: string, node: TreeOption): boolean {
  return matchLabel(pattern, typeof node.label === "string" ? node.label : "");
}

const showSearchEmpty = computed(() => {
  const pattern = trimmedSearch.value;
  if (pattern === "") return false;
  function containsMatch(nodes: TreeCategoryNode[]): boolean {
    return nodes.some(
      (node) =>
        treeNodeFilter(pattern, node) ||
        (node.children ? containsMatch(node.children as TreeCategoryNode[]) : false),
    );
  }
  return !containsMatch(treeData.value);
});

function renderIcon(name: string | null) {
  const Comp = getIconComponent(name);
  if (!Comp) return null;
  return h(
    NIcon,
    { size: 18, style: { marginRight: "6px", verticalAlign: "middle" } },
    { default: () => h(Comp) },
  );
}

function renderPrefix(info: { option: TreeOption }) {
  const cat = (info.option as TreeCategoryNode).category;
  return renderIcon(cat.icon);
}

function siblingCategories(cat: Category): Category[] {
  return reference.categories
    .filter((c) => c.parent_id === cat.parent_id && c.kind === cat.kind)
    .sort((a, b) => a.sort_order - b.sort_order);
}

async function persistOrder(siblings: Category[]) {
  try {
    await api.reorderCategories(siblings.map((c, i) => ({ id: c.id, sort_order: i })));
  } catch (e) {
    message.error(t("settings.categories.msg.sortFailed", { msg: errorMessage(e) }));
  }
}

async function moveCategory(cat: Category, dir: 1 | -1) {
  const siblings = siblingCategories(cat);
  const idx = siblings.findIndex((c) => c.id === cat.id);
  const target = idx + dir;
  if (idx === -1 || target < 0 || target >= siblings.length) return;
  [siblings[idx], siblings[target]] = [siblings[target]!, siblings[idx]!];
  await persistOrder(siblings);
}

function renderSuffix(info: { option: TreeOption }) {
  const cat = (info.option as TreeCategoryNode).category;
  const siblings = siblingCategories(cat);
  const idx = siblings.findIndex((c) => c.id === cat.id);
  const actions: VNode[] = [];
  function moveButton(dir: 1 | -1, disabled: boolean): VNode {
    return h(
      NButton,
      {
        size: "tiny",
        quaternary: true,
        class: "touch-hit-area",
        disabled,
        "data-testid": `category-move-${dir === -1 ? "up" : "down"}-${cat.id}`,
        onClick: (e: MouseEvent) => {
          e.stopPropagation();
          void moveCategory(cat, dir);
        },
      },
      () => t(dir === -1 ? "settings.categories.tree.moveUp" : "settings.categories.tree.moveDown"),
    );
  }
  if (isMobileTier.value) {
    actions.push(moveButton(-1, idx <= 0), moveButton(1, idx === -1 || idx >= siblings.length - 1));
  }
  actions.push(
    h(
      NButton,
      {
        size: "tiny",
        quaternary: true,
        onClick: (e: MouseEvent) => {
          e.stopPropagation();
          emit("edit", cat);
        },
      },
      () => t("settings.categories.tree.edit"),
    ),
  );
  actions.push(
    h(
      AppPopconfirm,
      {
        onPositiveClick: () => removeCategory(cat.id),
      },
      {
        default: () => t("settings.categories.tree.deleteConfirm"),
        trigger: () =>
          h(
            NButton,
            {
              size: "tiny",
              type: "error",
              quaternary: true,
              onClick: (e: MouseEvent) => e.stopPropagation(),
            },
            () => t("settings.categories.tree.delete"),
          ),
      },
    ),
  );
  return h(NSpace, { size: "small", align: "center" }, () => actions);
}

async function handleDrop(info: TreeDropInfo) {
  const { node: targetNode, dragNode, dropPosition } = info;
  if (dropPosition === "inside") {
    message.warning(t("settings.categories.tree.nestUnsupported"));
    return;
  }

  const dragCat = (dragNode as TreeCategoryNode).category;
  const targetCat = (targetNode as TreeCategoryNode).category;
  if (dragCat.parent_id !== targetCat.parent_id) {
    message.warning(t("settings.categories.tree.nestUnsupported"));
    return;
  }
  if (dragCat.kind !== targetCat.kind) {
    message.warning(t("settings.categories.tree.nestUnsupported"));
    return;
  }

  const siblings = siblingCategories(dragCat);

  const fromIdx = siblings.findIndex((c) => c.id === dragCat.id);
  let toIdx = siblings.findIndex((c) => c.id === targetCat.id);
  if (fromIdx === -1 || toIdx === -1) return;
  if (dropPosition === "after") toIdx++;

  const [moved] = siblings.splice(fromIdx, 1);
  if (fromIdx < toIdx) toIdx--;
  siblings.splice(toIdx, 0, moved);

  await persistOrder(siblings);
}

async function removeCategory(id: string) {
  try {
    await api.deleteCategory(id);
    message.success(t("settings.categories.msg.deleted"));
  } catch (e) {
    message.error(t("settings.categories.msg.deleteFailed", { msg: errorMessage(e) }));
  }
}
</script>

<template>
  <NSpace vertical :size="8">
    <NText depth="3" style="font-size: 12px" data-testid="category-tree-sort-hint">
      {{ t("settings.categories.tree.dragHint") }}
    </NText>
    <NInput
      v-model:value="searchTerm"
      clearable
      :placeholder="t('settings.categories.tree.searchPlaceholder')"
      style="width: 240px; max-width: 100%"
      data-testid="category-tree-search"
    />
    <NText
      v-if="showSearchEmpty"
      depth="3"
      style="font-size: 12px"
      data-testid="category-tree-search-empty"
    >
      {{ t("settings.categories.tree.searchEmpty") }}
    </NText>
    <NTree
      :data="treeData"
      :render-prefix="renderPrefix"
      :render-suffix="renderSuffix"
      :draggable="!isMobileTier"
      block-line
      :pattern="trimmedSearch"
      :filter="treeNodeFilter"
      :show-irrelevant-nodes="false"
      @drop="handleDrop"
    />
  </NSpace>
</template>
