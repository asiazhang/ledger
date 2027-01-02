import { mount, signal, Text, View } from "nsh";
import { type DataTableColumn } from "nsh/base";
import { Window } from "nsh/desktop";
import { ScrollableDataTable, scaledDataTableHeight } from "./ScrollableDataTable";

const SAMPLE_DATA = [
  {
    id: "r1",
    name: "招商银行信用卡日常餐饮超长名称测试截断效果",
    status: "正常",
    amount: "¥1,234.56",
    custom: "¥1,234.56",
  },
  {
    id: "r2",
    name: "Cash Wallet",
    status: "OK",
    amount: "¥89.00",
    custom: "¥89.00",
  },
];

const COLUMNS: DataTableColumn[] = [
  { key: "name", title: "名称", width: 140, grow: 1 },
  { key: "status", title: "状态", width: 80, align: "center" },
  { key: "amount", title: "金额", width: 100, align: "end" },
  {
    key: "custom",
    title: "自定义",
    width: 100,
    align: "end",
    renderCell: (cell) => (
      <View class="flex-1 flex-row items-center justify-end min-w-0">
        <Text class="min-w-0 text-[12px] leading-[18px] tabular-nums text-foreground truncate">
          {cell.text}
        </Text>
      </View>
    ),
  },
];

function ScrollableDataTableTestApp() {
  const lastContextMenuRow = signal<number | null>(null);
  const tableHeight = () =>
    scaledDataTableHeight({
      rowCount: SAMPLE_DATA.length,
      rowHeight: 36,
      headerHeight: 32,
      minHeight: 120,
    });

  return (
    <View class="flex-1 p-4 gap-4 bg-background">
      <Text testID="sdt-context-row">{String(lastContextMenuRow() ?? "none")}</Text>
      <View testID="sdt-height-wrapper" style={{ height: tableHeight() }}>
        <ScrollableDataTable
          testID="sdt-default"
          columns={COLUMNS}
          data={SAMPLE_DATA}
          rowHeight={36}
          headerHeight={32}
          class="flex-1 min-h-0 h-full w-full"
          onContextMenu={(e) => {
            if (e.row !== null && e.row !== undefined) {
              lastContextMenuRow.set(e.row);
            }
          }}
        />
      </View>
      <View style={{ height: 180 }}>
        <ScrollableDataTable
          testID="sdt-override-font"
          columns={[{ key: "name", title: "名称", width: 160 }]}
          data={SAMPLE_DATA}
          rowHeight={36}
          headerHeight={32}
          fontSize={16}
          class="flex-1 min-h-0 h-full w-full"
        />
      </View>
    </View>
  );
}

mount(() => <Window id="main">{ScrollableDataTableTestApp}</Window>);
