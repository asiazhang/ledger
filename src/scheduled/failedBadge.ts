import { h, type VNodeChild } from "vue";
import { NTag } from "naive-ui";
import { t } from "@ledger/i18n";

export function renderPlanNoteCell(
  note: string | null,
  planId: string,
  failedCount: number,
  wrapText = false,
): VNodeChild {
  const textNode = h("span", wrapText ? { style: "word-break: break-word;" } : null, note ?? "—");
  if (failedCount <= 0) return textNode;
  return h(
    "span",
    {
      style: "display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; min-width: 0;",
    },
    [
      textNode,
      h(
        NTag,
        {
          size: "small",
          type: "error",
          bordered: false,
          "data-testid": `failed-badge-${planId}`,
        },
        () => t("scheduled.list.failedBadge", { n: failedCount }),
      ),
    ],
  );
}
