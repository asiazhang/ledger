import { Scroll, View } from "nsh";
import { DataTable, type DataTableColumn, type DataTableProps } from "nsh/base";
import { isMobileTier } from "../state/responsive";

export const DEFAULT_DATA_TABLE_COLUMN_WIDTH = 120;

export function sumDataTableColumnWidths(columns: readonly DataTableColumn[]): number {
  let total = 0;
  for (const col of columns) {
    total += col.width ?? DEFAULT_DATA_TABLE_COLUMN_WIDTH;
  }
  return total;
}

export interface ScrollableDataTableProps<T = any> extends DataTableProps<T> {
  scrollTestID?: string;
}

export function ScrollableDataTable<T = any>(props: ScrollableDataTableProps<T>) {
  const minWidth = () => sumDataTableColumnWidths(props.columns ?? []);
  const isFlexFill = () => {
    const cls = props.class ?? "";
    return /\bflex-1\b/.test(cls) || /\bh-full\b/.test(cls);
  };
  const scrollTestID = () =>
    props.scrollTestID ?? (props.testID ? `${props.testID}-scroll` : undefined);

  return (
    <If
      when={isMobileTier()}
      else={
        <DataTable
          ref={props.ref}
          testID={props.testID}
          columns={props.columns}
          data={props.data}
          rowHeight={props.rowHeight}
          headerHeight={props.headerHeight}
          stripe={props.stripe}
          loading={props.loading}
          accessibilityLabel={props.accessibilityLabel}
          class={props.class}
          style={props.style}
          classes={props.classes}
          empty={props.empty}
          onRowActivate={props.onRowActivate}
          onDoublePress={props.onDoublePress}
          horizontalScrollbar={props.horizontalScrollbar}
        />
      }
    >
      <Scroll
        horizontal
        testID={scrollTestID()}
        class={isFlexFill() ? "flex-1 min-h-0 h-full w-full" : "w-full"}
      >
        <View
          class={isFlexFill() ? "h-full" : undefined}
          style={{ width: minWidth(), minWidth: "100%" }}
        >
          <DataTable
            ref={props.ref}
            testID={props.testID}
            columns={props.columns}
            data={props.data}
            rowHeight={props.rowHeight}
            headerHeight={props.headerHeight}
            stripe={props.stripe}
            loading={props.loading}
            accessibilityLabel={props.accessibilityLabel}
            class={props.class}
            style={props.style}
            classes={props.classes}
            empty={props.empty}
            onRowActivate={props.onRowActivate}
            onDoublePress={props.onDoublePress}
            horizontalScrollbar={false}
          />
        </View>
      </Scroll>
    </If>
  );
}
