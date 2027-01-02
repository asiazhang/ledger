import { setFontScale } from "nsh";
import { expect, open, test } from "nsh/test";
import {
  DEFAULT_DATA_TABLE_COLUMN_WIDTH,
  dataTableFontScale,
  scaleDataTableMetric,
  scaledDataTableHeight,
  sumDataTableColumnWidths,
} from "./ScrollableDataTable";

function findNode(nodes: any[], testID: string): any {
  for (const node of nodes) {
    if (node.testID === testID) return node;
    if (node.children) {
      const hit = findNode(node.children, testID);
      if (hit) return hit;
    }
  }
  return null;
}

function collectTextNodes(node: any, out: any[] = []): any[] {
  if (!node) return out;
  if (node.type === "text") out.push(node);
  for (const child of node.children ?? []) {
    collectTextNodes(child, out);
  }
  return out;
}

function findDirectChildOfScroll(scrollNode: any): any {
  return scrollNode?.children?.[0] ?? null;
}

test("ScrollableDataTable scaling helpers clamp at 1.0x and scale proportionally", () => {
  try {
    const cols = [
      { key: "a", title: "A", width: 100 },
      { key: "b", title: "B" },
    ];

    setFontScale(0.8);
    expect(dataTableFontScale()).toBe(1);
    expect(scaleDataTableMetric(36)).toBe(36);
    expect(scaleDataTableMetric(32)).toBe(32);
    expect(sumDataTableColumnWidths(cols)).toBe(100 + DEFAULT_DATA_TABLE_COLUMN_WIDTH);
    expect(scaledDataTableHeight({ rowCount: 3, rowHeight: 36, headerHeight: 32 })).toBe(
      3 * 36 + 32 + 6,
    );

    setFontScale(1.0);
    expect(dataTableFontScale()).toBe(1);
    expect(scaleDataTableMetric(36)).toBe(36);
    expect(sumDataTableColumnWidths(cols)).toBe(220);

    setFontScale(1.3);
    expect(dataTableFontScale()).toBeCloseTo(1.3, 4);
    expect(scaleDataTableMetric(36)).toBe(Math.round(36 * 1.3));
    expect(scaleDataTableMetric(32)).toBe(Math.round(32 * 1.3));
    expect(sumDataTableColumnWidths(cols)).toBe(
      Math.round(100 * 1.3) + Math.round(DEFAULT_DATA_TABLE_COLUMN_WIDTH * 1.3),
    );
    expect(scaledDataTableHeight({ rowCount: 3, rowHeight: 46, headerHeight: 32 })).toBe(
      3 * Math.round(46 * 1.3) + Math.round(32 * 1.3) + 6,
    );

    setFontScale(1.5);
    expect(scaleDataTableMetric(36)).toBe(54);
    expect(scaleDataTableMetric(32)).toBe(48);
    expect(sumDataTableColumnWidths(cols)).toBe(150 + 180);
    expect(
      scaledDataTableHeight({
        rowCount: 1,
        rowHeight: 36,
        headerHeight: 32,
        minHeight: 120,
      }),
    ).toBe(120);
    expect(
      scaledDataTableHeight({
        rowCount: 10,
        rowHeight: 56,
        headerHeight: 32,
        maxHeight: 520,
      }),
    ).toBe(520);
  } finally {
    setFontScale(1.0);
  }
});

test("ScrollableDataTable aligns default/custom cells, respects fontSize override, and scales mobile scroll width", async () => {
  const app1 = await open("./ScrollableDataTableTestApp.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 900,
    height: 700,
    fontScale: 1.0,
  });
  await app1.waitFor("id:sdt-default");

  const defaultTexts1 = collectTextNodes(findNode(app1.layoutTree(), "sdt-default"));
  expect(defaultTexts1.length).toBeGreaterThanOrEqual(8);
  const r0Start1 = defaultTexts1[0];
  const r0Center1 = defaultTexts1[1];
  const r0EndDefault1 = defaultTexts1[2];
  const r0EndCustom1 = defaultTexts1[3];
  expect(Math.abs(r0Start1.frame.y - r0EndCustom1.frame.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(r0Center1.frame.y - r0EndCustom1.frame.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(r0EndDefault1.frame.y - r0EndCustom1.frame.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(r0EndDefault1.frame.height - r0EndCustom1.frame.height)).toBeLessThanOrEqual(1);
  expect(r0EndDefault1.frame.height).toBe(18);
  expect(r0EndDefault1.frame.x).toBeGreaterThan(r0Center1.frame.x);
  expect(r0EndCustom1.frame.x).toBeGreaterThan(r0EndDefault1.frame.x);

  const overrideTexts1 = collectTextNodes(findNode(app1.layoutTree(), "sdt-override-font"));
  expect(overrideTexts1.length).toBeGreaterThanOrEqual(2);
  expect(overrideTexts1[0].frame.height).toBeGreaterThan(defaultTexts1[0].frame.height);

  const app15 = await open("./ScrollableDataTableTestApp.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 900,
    height: 700,
    fontScale: 1.5,
  });
  await app15.waitFor("id:sdt-default");
  const wrapper15 = findNode(app15.layoutTree(), "sdt-height-wrapper");
  expect(wrapper15.frame.height).toBe(2 * 54 + 48 + 6);
  const defaultTexts15 = collectTextNodes(findNode(app15.layoutTree(), "sdt-default"));
  expect(defaultTexts15.length).toBeGreaterThanOrEqual(8);
  expect(Math.abs(defaultTexts15[0].frame.y - defaultTexts15[3].frame.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(defaultTexts15[1].frame.y - defaultTexts15[3].frame.y)).toBeLessThanOrEqual(1);
  expect(Math.abs(defaultTexts15[2].frame.y - defaultTexts15[3].frame.y)).toBeLessThanOrEqual(1);
  expect(defaultTexts15[2].frame.height).toBe(27);
  expect(defaultTexts15[3].frame.height).toBe(27);

  const mobile1 = await open("./ScrollableDataTableTestApp.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 390,
    height: 700,
    fontScale: 1.0,
  });
  await mobile1.waitFor("id:sdt-default-scroll");
  const scrollInner1 = findDirectChildOfScroll(
    findNode(mobile1.layoutTree(), "sdt-default-scroll"),
  );
  expect(Math.round(scrollInner1.frame.width)).toBe(140 + 80 + 100 + 100);

  const mobile15 = await open("./ScrollableDataTableTestApp.tsx", {
    locale: "zh-Hans",
    clock: {},
    platform: "linux",
    width: 390,
    height: 700,
    fontScale: 1.5,
  });
  await mobile15.waitFor("id:sdt-default-scroll");
  const scrollInner15 = findDirectChildOfScroll(
    findNode(mobile15.layoutTree(), "sdt-default-scroll"),
  );
  expect(Math.round(scrollInner15.frame.width)).toBe(210 + 120 + 150 + 150);
});
