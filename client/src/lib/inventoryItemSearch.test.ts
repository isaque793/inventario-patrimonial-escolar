import { describe, expect, it } from "vitest";
import { filterInventoryItems } from "./inventoryItemSearch";

const items = [
  {
    propertyNumber: "94674116",
    description: "Conjunto escolar",
    conservationState: "Bom",
    expenseCode: "52.14",
  },
  {
    propertyNumber: "94674124",
    description: "Armário de aço",
    conservationState: "Regular",
    expenseCode: "52.10",
  },
];

describe("filterInventoryItems", () => {
  it("finds inventory by property number or description without case sensitivity", () => {
    expect(filterInventoryItems(items, "94674116", {})).toEqual([items[0]]);
    expect(filterInventoryItems(items, "CONJUNTO", {})).toEqual([items[0]]);
  });

  it("matches accented category labels without accents and returns every item for an empty query", () => {
    expect(filterInventoryItems(items, "armario", {})).toEqual([items[1]]);
    expect(
      filterInventoryItems(items, "MOBILIARIO", { "52.14": "Mobiliário" })
    ).toEqual([items[0]]);
    expect(filterInventoryItems(items, "  ", {})).toEqual(items);
  });
});
