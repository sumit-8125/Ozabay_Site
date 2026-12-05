import { useMemo, useState } from "react";
import { searchCatalog } from "../../utils/catalogSearch.js";

export default function CatalogSearch({ products, initialQuery, loading, error, onRetry, onClose, onProduct, onViewResults }) {
  const [query, setQuery] = useState(initialQuery);
  const matches = useMemo(() => query.trim() ? searchCatalog(products, query) : [], [products, query]);
  const preview = matches.slice(0, 12);
  const showMatches = !loading && !error && matches.length > 0;

  return (
    <>
      <button type="button" className="modal-close" aria-label="Close search" onClick={onClose}>×</button>
      <p className="eyebrow">Search OzaBay</p>
      <h2>Find a <em>piece.</em></h2>
      <div className="search-field">
        <input
          className="search-input"
          type="search"
          aria-label="Search products"
          autoFocus
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.nativeEvent.isComposing && showMatches) {
              event.preventDefault();
              onProduct(preview[0]);
            }
          }}
          placeholder="Search by product, craft, maker, place…"
        />
        {query && <button type="button" className="search-clear" onClick={() => setQuery("")}>Clear</button>}
      </div>
      <div className="search-results" aria-live="polite">
        {error ? (
          <p className="search-results__message">Couldn’t load the listings.</p>
        ) : loading ? (
          <p className="search-results__message">Loading maker listings…</p>
        ) : !query.trim() ? (
          <p className="search-results__message">Search names, crafts, makers, locations, or product details.</p>
        ) : showMatches ? (
          <>
            <p className="search-results__count">
              {matches.length} {matches.length === 1 ? "matching piece" : "matching pieces"}
              {matches.length > preview.length && ` · showing the best ${preview.length}`}
            </p>
            {preview.map((product) => (
              <button key={product.id} type="button"
                aria-label={`View ${product.name}, ${product.category}, ${product.price}`}
                onClick={() => onProduct(product)}>
                <img loading="lazy" decoding="async" src={product.image} alt="" />
                <span>
                  {product.name}
                  <small>{[product.category, product.artisan, product.craftState].filter(Boolean).join(" · ")}</small>
                </span>
                <strong>{product.price}</strong>
              </button>
            ))}
          </>
        ) : (
          <p className="search-results__message">No matching pieces. Try another name, craft, maker, or state.</p>
        )}
      </div>
      {error && <button type="button" className="text-link" onClick={onRetry}>Try again</button>}
      {showMatches && (
        <button type="button" className="hero-action search-view-all" onClick={() => onViewResults(query.trim())}>
          View {matches.length === 1 ? "1 result" : `all ${matches.length} results`} in marketplace
        </button>
      )}
    </>
  );
}
