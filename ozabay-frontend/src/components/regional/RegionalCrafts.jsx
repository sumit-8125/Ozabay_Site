import { useState } from "react";
import { INDIA_CRAFTS, INDIA_UTS, INDIA_MAP_POSITIONS } from "../../data/regionalCrafts.js";
import Reveal from "../shared/Reveal.jsx";

export default function RegionalCrafts({ onRegion, onProduct, getStateCatalog }) {
  const [selected, setSelected] = useState(INDIA_CRAFTS.find((state) => state.name === "Rajasthan") || INDIA_CRAFTS[0]);
  const [hovered, setHovered] = useState(null);
  const choose = (state) => setSelected(state);
  const { products: selectedProducts, vendorOnly, loading, error } = getStateCatalog(selected);
  const cover = vendorOnly ? selectedProducts[0]?.image : selected.image;

  return (
    <section className="oz-section regional-crafts" id="crafts-india">
      <div className="oz-container">
        <div className="section-head">
          <div><p className="eyebrow">A living atlas</p><h2>Crafted across <em>India.</em></h2></div>
          <p>Choose a region to explore its craft traditions and maker listings.</p>
        </div>
        <div className="india-atlas">
          <div className="india-atlas__map" role="group" aria-label="Select an Indian state">
            <svg viewBox="0 0 520 560" role="img" aria-label="Map of Indian states">
              <path d="M252 12 300 35 337 73 384 92 411 139 449 170 438 210 476 248 447 284 455 327 425 363 396 409 357 440 332 487 286 527 244 500 207 480 175 443 135 418 102 378 83 335 55 297 72 253 44 214 72 175 85 132 122 104 157 66 198 46 225 22Z"
                fill="none" stroke="currentColor" strokeWidth="1.2" opacity=".16" />
              {INDIA_MAP_POSITIONS.map((position) => {
                const state = INDIA_CRAFTS.find((item) => item.code === position.code)
                  || INDIA_UTS.find((item) => item.code === position.code);
                if (!state) return null;
                const active = selected.code === state.code;
                const hot = hovered === state.code;
                return (
                  <g key={state.code} transform={`translate(${position.x} ${position.y})`}
                    onMouseEnter={() => setHovered(state.code)}
                    onMouseLeave={() => setHovered(null)}>
                    <circle r={active ? 12 : hot ? 10 : 7} fill={active ? "#c49a5a" : "#17365f"} opacity={active ? 1 : .72} />
                    <circle r={active ? 17 : 13} fill="none" stroke="#c49a5a" opacity={active ? .8 : .0} />
                    <text x="13" y="4" fontSize="10" fill="currentColor">{state.code}</text>
                    <circle r="18" fill="transparent" role="button" tabIndex="0"
                      aria-label={`Explore ${state.name}`}
                      onClick={() => choose(state)}
                      onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") choose(state); }} />
                  </g>
                );
              })}
            </svg>
          </div>
          <aside className="india-craft-detail">
            {cover && !error && (
              <div className="india-craft-detail__image">
                <img src={cover} alt="" loading="lazy" decoding="async" />
                <div className="india-craft-detail__image-wash" />
                <span>{selected.name.toUpperCase()}</span>
              </div>
            )}
            <div className="india-craft-detail__body">
              <div className="india-craft-detail__meta"><span>{selected.code}</span><small>{selected.capital}</small></div>
              <h3>{selected.name}</h3>
              <p>{selected.description}</p>
              <p className="india-craft-cities">Craft centres · {selected.cities}</p>
              <div className="india-craft-list">
                {selected.crafts.map((craft, index) => (
                  <button key={craft} onClick={() => onRegion?.({ name: selected.name, filters: [], query: craft })}>
                    <span>0{index + 1}</span><strong>{craft}</strong><i>↗</i>
                  </button>
                ))}
              </div>
              <div className="india-product-rail-head">
                <span>{vendorOnly ? "Maker listings" : "Regional craft edits"}</span>
                <small>{loading ? "Loading…" : selectedProducts.length ? `${selectedProducts.length} pieces` : ""}</small>
              </div>
              {error ? <p role="alert">Unable to load {selected.name} listings. Please reload to try again.</p>
                : loading ? <p role="status">Loading {selected.name} listings…</p>
                : !selectedProducts.length ? <p role="status">No {selected.name} crafts are available yet.</p>
                : <div className="india-product-rail">
                  {selectedProducts.map((product) => (
                    <button key={product.id} onClick={() => onProduct?.(product)}>
                      <img src={product.image} alt="" loading="lazy" decoding="async" />
                      <span>{vendorOnly ? product.name : product.craft}</span>
                    </button>
                  ))}
                </div>}
              <button type="button" className="hero-action" onClick={() => onRegion?.({ name: selected.name, filters: [], query: "" })}>
                Explore {selected.name} crafts ↗
              </button>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}
