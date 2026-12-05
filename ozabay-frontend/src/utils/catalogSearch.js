export const normalizeSearchText = (value) =>
  String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();

const getProductSearchScore = (product, normalizedQuery) => {
  const fields = {
    name: normalizeSearchText(product.name),
    category: normalizeSearchText(product.category),
    maker: normalizeSearchText(product.artisan),
    details: normalizeSearchText(
      [
        product.description,
        product.story,
        product.city,
        product.craftState,
        product.material,
        product.offer,
      ]
        .filter(Boolean)
        .join(" "),
    ),
  };
  const allText = Object.values(fields).join(" ");
  const terms = normalizedQuery.split(/\s+/);
  if (terms.some((term) => !allText.includes(term))) return null;

  let score = fields.name === normalizedQuery ? 100 : 0;
  if (fields.name.startsWith(normalizedQuery)) score += 50;
  if (fields.name.includes(normalizedQuery)) score += 30;

  for (const term of terms) {
    if (fields.name.includes(term)) score += 12;
    else if (fields.category.includes(term)) score += 8;
    else if (fields.maker.includes(term)) score += 6;
    else score += 2;
  }
  return score;
};

export function searchCatalog(products, query) {
  const term = normalizeSearchText(query);
  if (!term) return products;
  return products
    .map((product) => ({ product, score: getProductSearchScore(product, term) }))
    .filter(({ score }) => score !== null)
    .sort((a, b) => b.score - a.score)
    .map(({ product }) => product);
}

export function catalogStates(products) {
  const states = new Map();
  for (const product of products) {
    const label = product.craftState?.trim();
    if (label) {
      const key = normalizeSearchText(label);
      if (!states.has(key)) states.set(key, label);
    }
  }
  return [...states].sort(([, first], [, second]) => first.localeCompare(second));
}
