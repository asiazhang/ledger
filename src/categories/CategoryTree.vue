<script setup lang="ts">
import { errorMessage } from "@ledger/utils/errors";
import { computed, h, type VNode } from "vue";
import { NButton, NIcon, NSpace, NText, NTree, useMessage } from "naive-ui";
import type { TreeOption, TreeDropInfo } from "naive-ui";
import AppPopconfirm from "@ledger/ui-kit/AppPopconfirm.vue";
import { api } from "@ledger/api";
import { useReferenceStore } from "@/stores/reference";
import { useWindowTier } from "@ledger/window-tier";
import { getIconComponent } from "@ledger/utils/icon";
import { buildCategoryTree } from "@ledger/utils/category-tree";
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
  if (isMobileTier.value) {
    actions.push(
      h(
        NButton,
        {
          size: "tiny",
          quaternary: true,
          disabled: idx <= 0,
          "data-testid": `category-move-up-${cat.id}`,
          onClick: (e: MouseEvent) => {
            e.stopPropagation();
            void moveCategory(cat, -1);
          },
        },
        () => t("settings.categories.tree.moveUp"),
      ),
      h(
        NButton,
        {
          size: "tiny",
          quaternary: true,
          disabled: idx === -1 || idx >= siblings.length - 1,
          "data-testid": `category-move-down-${cat.id}`,
          onClick: (e: MouseEvent) => {
            e.stopPropagation();
            void moveCategory(cat, 1);
          },
        },
        () => t("settings.categories.tree.moveDown"),
      ),
    );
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
  if (dragCat.kind !== targetCat.kind) return;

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
    <NTree
      :data="treeData"
      :render-prefix="renderPrefix"
      :render-suffix="renderSuffix"
      :draggable="!isMobileTier"
      block-line
      :default-expand-all="true"
      @drop="handleDrop"
    />
  </NSpace>
</template>
