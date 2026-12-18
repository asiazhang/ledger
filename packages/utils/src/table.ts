import type { DataTableColumn } from "naive-ui";

export function sumFixedColumnWidths<T>(columns: DataTableColumn<T>[]): number {
  return columns.reduce((sum, col) => {
    const width = typeof col.width === "number" ? col.width : 0;
    const minWidth = typeof col.minWidth === "number" ? col.minWidth : 0;
    return sum + Math.max(width, minWidth);
  }, 0);
}
