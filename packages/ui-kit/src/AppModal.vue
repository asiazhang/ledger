<script setup lang="ts">
import { computed, nextTick, onUnmounted, useAttrs, useId, useSlots, watch } from "vue";
import { NModal } from "naive-ui";
import { useOverlayReporting } from "./useOverlayReporting";
import { registerSnapshotDirtyGuard } from "./dirtyFormRegistry";
import { useIsTabletPortraitTier, useWindowTier } from "@ledger/window-tier";
import { MOBILE_CARD_CLASS } from "./app-modal.css.ts";

defineOptions({ inheritAttrs: false });

type CardSize = "sm" | "md" | "lg";
type DirtySource = boolean | (() => boolean);
type ConfirmDiscard = () => boolean | Promise<boolean>;

const CARD_WIDTH_PX: Record<CardSize, number> = { sm: 420, md: 480, lg: 560 };

const MOBILE_CARD_STYLE = {
  width: "calc(100vw - 32px)",
  height: "calc(100dvh - 32px - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px))",
};

const TABLET_CARD_STYLE_MAX_HEIGHT = "calc(100dvh - 48px)";
const TABLET_CARD_DEFAULT_WIDTH_PX = 560;

const props = withDefaults(
  defineProps<{
    maskClosable?: boolean;
    cardSize?: CardSize;
    bordered?: boolean;
    displayDirective?: "if" | "show";
    closeOnEsc?: boolean;
    isDirty?: DirtySource;
    onConfirmDiscard?: ConfirmDiscard;
    snapshotDirtyGuard?: boolean;
  }>(),
  {
    maskClosable: false,
    bordered: false,
    displayDirective: "if",
    closeOnEsc: true,
    isDirty: false,
    snapshotDirtyGuard: false,
  },
);

const attrs = useAttrs();
const slots = useSlots();
const titleId = useId();

const scopeSuffix = titleId.replace(/[^\w-]/g, "-");
const titleScopeClass = `app-modal-title-${scopeSuffix}`;
const modalScopeClass = `app-modal-scope-${scopeSuffix}`;
const modalClasses = computed(
  () =>
    [
      isMobileTier.value ? MOBILE_CARD_CLASS : undefined,
      props.snapshotDirtyGuard ? modalScopeClass : undefined,
    ]
      .filter(Boolean)
      .join(" ") || undefined,
);
const hasTitleSource = computed(() => attrs.title !== undefined || slots.header !== undefined);
const labelledBy = computed(() => {
  if (typeof attrs["aria-labelledby"] === "string") return attrs["aria-labelledby"];
  const preset = attrs.preset;
  if (preset !== "card" && preset !== "dialog" && preset !== "confirm") return undefined;
  return hasTitleSource.value ? titleId : undefined;
});
const mergedHeaderClass = computed(() =>
  [titleScopeClass, typeof attrs["header-class"] === "string" ? attrs["header-class"] : undefined]
    .filter(Boolean)
    .join(" "),
);
const mergedTitleClass = computed(() =>
  [titleScopeClass, typeof attrs["title-class"] === "string" ? attrs["title-class"] : undefined]
    .filter(Boolean)
    .join(" "),
);

const forwardedAttrs = computed(() => {
  const {
    "aria-labelledby": _labelledBy,
    "onUpdate:show": _onUpdateShow,
    show: _show,
    "header-class": _headerClass,
    "title-class": _titleClass,
    ...rest
  } = attrs;
  return rest;
});

async function assignTitleId(): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    await nextTick();
    const scope = document.querySelector(`.${titleScopeClass}`);
    if (!scope) continue;
    const el =
      scope.querySelector(".n-card-header__main") ??
      scope.querySelector(".n-dialog__title") ??
      scope;
    el.id = titleId;
    return;
  }
}

function resolveDirty(): boolean {
  return typeof props.isDirty === "function" ? props.isDirty() : Boolean(props.isDirty);
}

async function confirmDiscard(): Promise<boolean> {
  if (!props.onConfirmDiscard) return false;
  return Boolean(await props.onConfirmDiscard());
}

const { onUpdateShow, resolvedShow } = useOverlayReporting("modal", {
  beforeClose: () => {
    if (!resolveDirty()) return true;
    return props.onConfirmDiscard ? props.onConfirmDiscard() : false;
  },
});

let unregisterSnapshotDirtyGuard: (() => void) | null = null;
watch(
  [resolvedShow, () => props.snapshotDirtyGuard],
  ([show, enabled]) => {
    unregisterSnapshotDirtyGuard?.();
    unregisterSnapshotDirtyGuard = null;
    if (!show || !enabled) return;
    unregisterSnapshotDirtyGuard = registerSnapshotDirtyGuard(
      () => document.querySelector(`.${modalScopeClass}`) as HTMLElement | null,
    );
  },
  { immediate: true },
);
onUnmounted(() => {
  unregisterSnapshotDirtyGuard?.();
  unregisterSnapshotDirtyGuard = null;
});

watch(
  resolvedShow,
  (value) => {
    if (value) void assignTitleId();
  },
  { immediate: true },
);

function callUpdateShowHandler(value: boolean): void {
  const handler = attrs["onUpdate:show"];
  const handlers = Array.isArray(handler) ? handler : handler ? [handler] : [];
  for (const fn of handlers) {
    if (typeof fn === "function") (fn as (v: boolean) => void)(value);
  }
}

async function handleUpdateShow(value: boolean): Promise<void> {
  if (!value && resolvedShow.value && resolveDirty()) {
    if (!(await confirmDiscard())) return;
  }
  onUpdateShow(value);
  callUpdateShowHandler(value);
}

let triggerElement: HTMLElement | null = null;
watch(resolvedShow, (value, previous) => {
  if (value && !previous) {
    const active = document.activeElement;
    triggerElement = active instanceof HTMLElement && active !== document.body ? active : null;
    return;
  }
  if (!value && previous) {
    const target = triggerElement;
    triggerElement = null;
    if (target && document.contains(target)) {
      void nextTick(() => target.focus({ preventScroll: true }));
    }
  }
});

const tier = useWindowTier();
const isMobileTier = computed(() => tier.value === "mobile");
const isTabletPortraitTier = useIsTabletPortraitTier();

const cardStyle = computed(() => {
  if (isTabletPortraitTier.value) {
    const widthPx =
      props.cardSize === undefined ? TABLET_CARD_DEFAULT_WIDTH_PX : CARD_WIDTH_PX[props.cardSize];
    return {
      width: `min(${widthPx}px, calc(100vw - 32px))`,
      height: "auto",
      maxHeight: TABLET_CARD_STYLE_MAX_HEIGHT,
    };
  }
  if (isMobileTier.value) return MOBILE_CARD_STYLE;
  return props.cardSize === undefined ? undefined : { width: `${CARD_WIDTH_PX[props.cardSize]}px` };
});
</script>

<template>
  <NModal
    :class="modalClasses"
    :mask-closable="maskClosable"
    :bordered="bordered"
    :style="cardStyle"
    :show="resolvedShow"
    :display-directive="displayDirective"
    :close-on-esc="closeOnEsc"
    :aria-labelledby="labelledBy"
    :header-class="mergedHeaderClass"
    :title-class="mergedTitleClass"
    v-bind="forwardedAttrs"
    @update:show="handleUpdateShow"
  >
    <template v-for="(_, name) in $slots" :key="name" #[name]="slotProps">
      <slot :name="name" v-bind="slotProps ?? {}" />
    </template>
  </NModal>
</template>
