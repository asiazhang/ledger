import { expect, test } from "nsh/test";
import { compareNullableNumber, compareNullableText, nextTableSort, sortRows } from "./tableSort";

test("sortRows preserves input order when sort is null and handles numeric/text sorting", () => {
  const rows = [
    { id: "a", name: "星巴克", amount: 300 },
    { id: "b", name: "阿尔法", amount: null as number | null },
    { id: "c", name: "苹果", amount: 1200 },
    { id: "d", name: "麦当劳", amount: 100 },
  ];
  const comparators = {
    name: (a: (typeof rows)[number], b: (typeof rows)[number], dir: number) =>
      compareNullableText(a.name, b.name, dir),
    amount: (a: (typeof rows)[number], b: (typeof rows)[number], dir: number) =>
      compareNullableNumber(a.amount, b.amount, dir),
  };

  expect(sortRows(rows, null, comparators).map((r) => r.id)).toEqual(["a", "b", "c", "d"]);
  expect(
    sortRows(rows, { key: "amount", direction: "descending" }, comparators).map((r) => r.id),
  ).toEqual(["c", "a", "d", "b"]);
  expect(
    sortRows(rows, { key: "amount", direction: "ascending" }, comparators).map((r) => r.id),
  ).toEqual(["d", "a", "c", "b"]);
  expect(
    sortRows(rows, { key: "name", direction: "ascending" }, comparators).map((r) => r.id),
  ).toEqual([...rows].sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN")).map((r) => r.id));
  const asciiRows = [
    { id: "1", name: "Charlie", amount: 1 },
    { id: "2", name: "Alpha", amount: 2 },
    { id: "3", name: null as string | null, amount: 3 },
    { id: "4", name: "Bravo", amount: 4 },
  ];
  expect(
    sortRows(
      asciiRows,
      { key: "name", direction: "ascending" },
      {
        name: (a, b, dir) => compareNullableText(a.name, b.name, dir),
      },
    ).map((r) => r.id),
  ).toEqual(["2", "4", "1", "3"]);
  expect(rows.map((r) => r.id)).toEqual(["a", "b", "c", "d"]);
});

test("nextTableSort cycles default direction, opposite direction, then null", () => {
  const s1 = nextTableSort(null, "amount", "descending");
  expect(s1).toEqual({ key: "amount", direction: "descending" });
  const s2 = nextTableSort(s1, "amount", "descending");
  expect(s2).toEqual({ key: "amount", direction: "ascending" });
  const s3 = nextTableSort(s2, "amount", "descending");
  expect(s3).toBe(null);

  const t1 = nextTableSort(null, "name", "ascending");
  expect(t1).toEqual({ key: "name", direction: "ascending" });
  const t2 = nextTableSort(t1, "name", "ascending");
  expect(t2).toEqual({ key: "name", direction: "descending" });
  const t3 = nextTableSort(t2, "name", "ascending");
  expect(t3).toBe(null);

  expect(nextTableSort(s1, "name", "ascending")).toEqual({ key: "name", direction: "ascending" });
});
