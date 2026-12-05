import { useEffect, useMemo, useRef, useState } from "react";
import "./ProductShowcase.css";

const SLIDE_INTERVAL_MS = 3200;
const RELATED_LIMIT = 8;

export default function ProductShowcase({ products = [], onOpenProduct, onOpenCollection }) {
  const [category, setCategory] = useState("All");
  const [selectedId, setSelectedId] = useState(null);
  const [paused, setPaused] = useState(false);
  const trackRef = useRef(null);
  const touchTimer = useRef(null);

  const categories = useMemo(() => ["All", ...new Set(products.map((p) => p.category).filter(Boolean))], [products]);
  const slides = useMemo(() => category === "All" ? products : products.filter((p) => p.category === category), [products, category]);
  const selected = products.find((p) => String(p.id) === String(selectedId)) || null;
  const related = useMemo(() => {
    if (!selected) return { same: [], other: [] };
    const others = products.filter((p) => p.id !== selected.id);
    const same = others.filter((p) => p.category === selected.category);
    const other = others.filter((p) => p.category !== selected.category);
    return { same: same.slice(0, RELATED_LIMIT), other: other.slice(0, Math.max(4, RELATED_LIMIT - same.length)) };
  }, [products, selected]);

  useEffect(() => {
    if (selectedId && !selected) setSelectedId(null);
    if (!categories.includes(category)) setCategory("All");
  }, [categories, category, selected, selectedId]);

  useEffect(() => {
    if (trackRef.current) trackRef.current.scrollTo({ left: 0 });
  }, [category]);

  useEffect(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (reduce || paused || slides.length < 2) return undefined;
    const timer = window.setInterval(() => {
      const track = trackRef.current;
      if (!track) return;
      const card = track.firstElementChild;
      const step = card ? card.getBoundingClientRect().width + 16 : 240;
      const atEnd = track.scrollLeft + track.clientWidth >= track.scrollWidth - 4;
      track.scrollTo({ left: atEnd ? 0 : track.scrollLeft + step, behavior: "smooth" });
    }, SLIDE_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [paused, slides.length, category]);

  const touchPause = () => { window.clearTimeout(touchTimer.current); setPaused(true); };
  const touchResume = () => {
    window.clearTimeout(touchTimer.current);
    touchTimer.current = window.setTimeout(() => setPaused(false), 5000);
  };
  useEffect(() => () => window.clearTimeout(touchTimer.current), []);

  const nudge = (direction) => {
    const track = trackRef.current;
    if (track) track.scrollBy({ left: direction * track.clientWidth * 0.8, behavior: "smooth" });
  };
  if (!products.length) return null;

  const relatedCard = (product) => (
    <button type="button" key={product.id} className="pshow__mini" onClick={() => onOpenProduct?.(product)}>
      <img loading="lazy" decoding="async" src={product.image} alt={product.name} />
      <strong>{product.name}</strong><small>{product.price}</small>
    </button>
  );

  return (
    <section className="oz-section pshow" aria-label="Featured pieces">
      <div className="oz-container">
        <div className="section-head">
          <div><p className="eyebrow">Fresh from the makers</p><h2>Slide through <em>every craft.</em></h2></div>
          <p>Pieces from every category, sliding by. Tap one to see what goes with it.</p>
        </div>
        <div className="pshow__chips" role="tablist" aria-label="Filter by category">
          {categories.map((name) => <button key={name} type="button" role="tab" aria-selected={category === name}
            className={category === name ? "is-active" : ""} onClick={() => setCategory(name)}>{name}</button>)}
        </div>
        <div className="pshow__stage" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}
          onFocus={() => setPaused(true)} onBlur={() => setPaused(false)}
          onTouchStart={touchPause} onTouchEnd={touchResume} onTouchCancel={touchResume}>
          <button type="button" className="pshow__arrow pshow__arrow--prev" aria-label="Previous pieces" onClick={() => nudge(-1)}>‹</button>
          <div className="pshow__track" ref={trackRef}>
            {slides.map((product) => <button type="button" key={product.id}
              className={`pshow__card${String(product.id) === String(selectedId) ? " is-selected" : ""}`}
              aria-pressed={String(product.id) === String(selectedId)} onClick={() => setSelectedId(product.id)}>
              <img loading="lazy" decoding="async" src={product.image} alt={product.name} />
              <span>{product.category}</span><strong>{product.name}</strong><small>{product.price}</small>
            </button>)}
          </div>
          <button type="button" className="pshow__arrow pshow__arrow--next" aria-label="Next pieces" onClick={() => nudge(1)}>›</button>
        </div>
        {selected && <div className="pshow__panel" role="region" aria-label={`Related to ${selected.name}`}>
          <div className="pshow__panel-head">
            <img src={selected.image} alt="" />
            <div><span>{selected.category}</span><h3>{selected.name}</h3><p>{selected.price}</p></div>
            <div className="pshow__panel-actions">
              <button type="button" className="hero-action" onClick={() => onOpenProduct?.(selected)}>View piece ↗</button>
              <button type="button" className="text-link" onClick={() => onOpenCollection?.(selected.category)}>All {selected.category} ↗</button>
              <button type="button" className="text-link" onClick={() => setSelectedId(null)} aria-label="Close related pieces">Close ×</button>
            </div>
          </div>
          {related.same.length > 0 && <><h4>More in {selected.category}</h4><div className="pshow__grid">{related.same.map(relatedCard)}</div></>}
          {related.other.length > 0 && <><h4>You may also like</h4><div className="pshow__grid">{related.other.map(relatedCard)}</div></>}
          {!related.same.length && !related.other.length && <p className="pshow__empty">This is the only piece listed right now.</p>}
        </div>}
      </div>
    </section>
  );
}
