import { useEffect, useState } from "react";

export const comparisonLimit = 3;
const storageKey = "ozabay-compare";

function readSelection() {
  try {
    const ids = JSON.parse(sessionStorage.getItem(storageKey));
    if (Array.isArray(ids)) {
      return [...new Set(ids.filter((id) => typeof id === "string"))].slice(0, comparisonLimit);
    }
  } catch { /* Comparison also works without browser storage. */ }
  return [];
}

export function useProductComparison(listingsById, catalogLoaded) {
  const [ids, setIds] = useState(readSelection);
  const products = ids.map((id) => listingsById.get(id)).filter(Boolean);

  useEffect(() => {
    if (!catalogLoaded) return;
    const availableIds = ids.filter((id) => listingsById.has(id));
    if (availableIds.length !== ids.length) {
      setIds(availableIds);
      return;
    }
    try {
      if (ids.length) sessionStorage.setItem(storageKey, JSON.stringify(ids));
      else sessionStorage.removeItem(storageKey);
    } catch { /* Keep the in-memory selection. */ }
  }, [ids, listingsById, catalogLoaded]);

  function toggle(id) {
    setIds((current) => {
      if (current.includes(id)) return current.filter((selected) => selected !== id);
      if (current.length >= comparisonLimit || !listingsById.has(id)) return current;
      return [...current, id];
    });
  }

  return { ids, products, toggle };
}
