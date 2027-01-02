import { fontScale, Scroll, Text, View } from "nsh";
import { DataTable, type DataTableColumn, type DataTableProps } from "nsh/base";
import { isMobileTier } from "../state/responsive";

export const DEFAULT_DATA_TABLE_COLUMN_WIDTH = 120;
export const DEFAULT_DATA_TABLE_HEADER_HEIGHT = 32;
export const DEFAULT_DATA_TABLE_ROW_HEIGHT = 36;
export const DEFAULT_DATA_TABLE_FONT_SIZE = 12;
export const DEFAULT_DATA_TABLE_BORDER_ALLOWANCE = 6;

export const DEFAULT_DATA_TABLE_SORT_CLASSES: NonNullable<DataTableProps["classes"]> = {
  headerCellSorted: "text-primary font-semibold",
  headerContent: "gap-0.5",
  sortIndicator: "rounded-[4px] hover:bg-accent/70",
  sortAscending: "text-muted-foreground/35 selected:text-primary",
  sortDescending: "text-muted-foreground/35 selected:text-primary",
};

export function dataTableFontScale(): number {
  return Math.max(1, fontScale());
}

export function scaleDataTableMetric(base: number, scale = dataTableFontScale()): number {
  return Math.round(base * scale);
}

export interface ScaledDataTableHeightOptions {
  rowCount: number;
  rowHeight: number;
  headerHeight?: number;
  borderAllowance?: number;
  minHeight?: number;
  maxHeight?: number;
}

export function scaledDataTableHeight(options: ScaledDataTableHeightOptions): number {
  const scale = dataTableFontScale();
  const rowHeight = scaleDataTableMetric(options.rowHeight, scale);
  const headerHeight = scaleDataTableMetric(
    options.headerHeight ?? DEFAULT_DATA_TABLE_HEADER_HEIGHT,
    scale,
  );
  const allowance = options.borderAllowance ?? DEFAULT_DATA_TABLE_BORDER_ALLOWANCE;
  let height = options.rowCount * rowHeight + headerHeight + allowance;
  if (options.minHeight !== undefined) height = Math.max(options.minHeight, height);
  if (options.maxHeight !== undefined) height = Math.min(options.maxHeight, height);
  return height;
}

export function sumDataTableColumnWidths(
  columns: readonly DataTableColumn[],
  scale = dataTableFontScale(),
): number {
  let total = 0;
  for (const col of columns) {
    total += scaleDataTableMetric(col.width ?? DEFAULT_DATA_TABLE_COLUMN_WIDTH, scale);
  }
  return total;
}

function renderDefaultDataTableCell(
  text: string,
  align: DataTableColumn["align"],
  fontSize: number,
) {
  const justifyClass =
    align === "end" ? "justify-end" : align === "center" ? "justify-center" : "justify-start";
  const textAlignClass =
    align === "end" ? "tabular-nums text-right" : align === "center" ? "text-center" : "flex-1";
  const textStyle =
    fontSize !== DEFAULT_DATA_TABLE_FONT_SIZE
      ? { fontSize, lineHeight: Math.round(fontSize * 1.5) }
      : undefined;
  return (
    <View class={`flex-1 flex-row items-center min-w-0 ${justifyClass}`}>
      <Text
        class={`min-w-0 text-[12px] leading-[18px] text-foreground truncate ${textAlignClass}`}
        style={textStyle}
      >
        {text}
      </Text>
    </View>
  );
}

export interface ScrollableDataTableProps<T = any> extends DataTableProps<T> {
  scrollTestID?: string;
}

export function ScrollableDataTable<T = any>(props: ScrollableDataTableProps<T>) {
  const scale = () => dataTableFontScale();
  const effectiveFontSize = () => props.fontSize ?? DEFAULT_DATA_TABLE_FONT_SIZE;
  const scaledRowHeight = () =>
    scaleDataTableMetric(props.rowHeight ?? DEFAULT_DATA_TABLE_ROW_HEIGHT, scale());
  const scaledHeaderHeight = () =>
    scaleDataTableMetric(props.headerHeight ?? DEFAULT_DATA_TABLE_HEADER_HEIGHT, scale());
  const scaledColumns = (): DataTableColumn[] => {
    const s = scale();
    const fontSize = effectiveFontSize();
    return (props.columns ?? []).map((col) => {
      const width = scaleDataTableMetric(col.width ?? DEFAULT_DATA_TABLE_COLUMN_WIDTH, s);
      if (col.renderCell) {
        return { ...col, width };
      }
      const align = col.align;
      return {
        ...col,
        width,
        renderCell: (cell) => renderDefaultDataTableCell(cell.text, align, fontSize),
      };
    });
  };
  const minWidth = () => sumDataTableColumnWidths(props.columns ?? [], scale());
  const isFlexFill = () => {
    const cls = props.class ?? "";
    return /\bflex-1\b/.test(cls) || /\bh-full\b/.test(cls);
  };
  const scrollTestID = () =>
    props.scrollTestID ?? (props.testID ? `${props.testID}-scroll` : undefined);

  const mergedClasses = () => ({
    ...DEFAULT_DATA_TABLE_SORT_CLASSES,
    ...props.classes,
  });

  const renderDataTable = (horizontalScrollbar: DataTableProps<T>["horizontalScrollbar"]) => (
    <DataTable
      ref={props.ref}
      testID={props.testID}
      columns={scaledColumns()}
      data={props.data}
      rowHeight={scaledRowHeight()}
      headerHeight={scaledHeaderHeight()}
      stripe={props.stripe}
      loading={props.loading}
      fontSize={effectiveFontSize()}
      sort={props.sort}
      onSortChange={props.onSortChange}
      accessibilityLabel={props.accessibilityLabel}
      class={props.class}
      style={props.style}
      classes={mergedClasses()}
      empty={props.empty}
      onRowActivate={props.onRowActivate}
      onDoublePress={props.onDoublePress}
      onContextMenu={props.onContextMenu}
      horizontalScrollbar={horizontalScrollbar}
    />
  );

  return (
    <If when={isMobileTier()} else={renderDataTable(props.horizontalScrollbar)}>
      <Scroll
        horizontal
        testID={scrollTestID()}
        class={isFlexFill() ? "flex-1 min-h-0 h-full w-full" : "w-full"}
      >
        <View
          class={isFlexFill() ? "h-full" : undefined}
          style={{ width: minWidth(), minWidth: "100%" }}
        >
          {renderDataTable(false)}
        </View>
      </Scroll>
    </If>
  );
}
