type SearchableInventoryItem = {
  propertyNumber?: string | null;
  description?: string | null;
  technicalDetails?: string | null;
  expenseCode?: string | null;
  conservationState?: string | null;
  currentSituation?: string | null;
};

function normalizeSearchText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function filterInventoryItems<T extends SearchableInventoryItem>(
  items: T[],
  searchTerm: string,
  categoryLabels: Record<string, string>
) {
  const query = normalizeSearchText(searchTerm.trim());
  if (!query) return items;

  return items.filter(item =>
    [
      item.propertyNumber,
      item.description,
      item.technicalDetails,
      item.expenseCode,
      item.expenseCode ? categoryLabels[item.expenseCode] : "",
      item.conservationState,
      item.currentSituation,
    ]
      .filter(Boolean)
      .some(value => normalizeSearchText(String(value)).includes(query))
  );
}
