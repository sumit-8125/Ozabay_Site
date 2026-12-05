import { useState } from "react";
import ProductShare from "../product/ProductShare.jsx";

export default function StateCraftMarketplace({
  state, products, vendorOnly, loading, error, onBack, onProduct, onBrowse, onAdd, onToggleWish, wish,
}) {
  const [craftFilter, setCraftFilter] = useState(
    () => new URLSearchParams(window.location.search).get("craft") || "All",
  );
  const craftOf = (product) => vendorOnly ? product.category : product.craft;
  const matchesFilter = (craft) => craft.toLowerCase() === craftFilter.toLowerCase();
  const shown = products.filter((product) => craftFilter === "All" || matchesFilter(craftOf(product)));
  const crafts = vendorOnly ? [...new Set(products.map(craftOf))] : state.crafts;
  const heroImage = vendorOnly ? products[0]?.image : state.image;
  const heroAlt = vendorOnly ? products[0]?.name : `Craft inspiration from ${state.name}`;

  return (
    <section className="state-market-page"><div className="oz-container">
      <button className="state-market-back" onClick={onBack}>Back to India Craft Atlas</button>
      <div className="state-market-hero">
        <div><p className="eyebrow">Regional craft edit</p><h1>{state.name}<em> craft.</em></h1>
          <p>{vendorOnly
            ? `Shop pieces made in ${state.name} and listed by OzaBay makers.`
            : `Explore the traditions of ${state.name} and browse related pieces from OzaBay makers.`}</p>
          <div className="state-market-meta"><span>Craft centres</span><strong>{state.cities}</strong></div>
        </div>
        {heroImage && !error && <div className="state-market-hero-art"><img src={heroImage} alt={heroAlt} /></div>}
      </div>
      {error ? <p className="state-market-empty" role="alert">Unable to load {state.name} listings. Please reload to try again.</p>
        : loading ? <p className="state-market-empty" role="status">Loading {state.name} listings…</p>
        : !products.length ? <p className="state-market-empty" role="status">No {state.name} crafts are available yet.</p>
        : <>
          <div className="state-market-filters">
            {["All", ...crafts].map((craft) => <button key={craft} aria-pressed={matchesFilter(craft)}
              className={matchesFilter(craft) ? "active" : ""} onClick={() => setCraftFilter(craft)}>{craft}</button>)}
          </div>
          <div className="state-market-grid">
            {shown.map((product) => {
              const saved = wish.includes(String(product.id));
              const title = vendorOnly ? product.name : product.craft;
              return <article className="state-market-card" key={product.id}>
                <button className="state-market-image" onClick={() => onProduct(product)}>
                  <img loading="lazy" src={product.image} alt={title} />
                </button>
                <div className="state-market-card-copy"><small>{vendorOnly ? product.artisan : product.city}</small>
                  <button className="state-market-name" onClick={() => onProduct(product)}>{title}</button>
                  <div>
                    {vendorOnly && <strong>{product.price}</strong>}
                    <ProductShare product={product} />
                    <button className="state-market-wish" aria-pressed={saved} aria-label={`Save ${title}`}
                      onClick={() => onToggleWish(product)}>{saved ? "♥" : "♡"}</button>
                  </div>
                  {vendorOnly
                    ? <button className="state-market-add" onClick={() => onAdd(product)}>Add to bag</button>
                    : <button className="state-market-add" onClick={() => onBrowse(product)}>Browse maker listings</button>}
                </div>
              </article>;
            })}
          </div>
          {!shown.length && <p role="status">No {craftFilter} listings are available in {state.name}.</p>}
        </>}
    </div></section>
  );
}
