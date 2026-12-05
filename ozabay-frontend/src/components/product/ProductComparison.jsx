import { useRef, useState } from "react";
import { comparisonLimit } from "../../hooks/useProductComparison.js";
import "./ProductComparison.css";

const fields = [
  ["Price", (p) => p.price],
  ["Discount", (p) => p.discountPercent ? `${p.discountPercent}%` : "None"],
  ["Maker", (p) => p.artisan],
  ["Category", (p) => p.category],
  ["State of origin", (p) => p.craftState || "Not listed"],
  ["7-day refund requests", (p) => p.refundsEnabled ? "Offered" : "Not offered"],
];

export default function ProductComparison({ products, onRemove, onView }) {
  const dialogRef = useRef(null);
  const [differencesOnly, setDifferencesOnly] = useState(false);
  const rows = fields.map(([label, format]) => ({ label, values: products.map(format) }))
    .filter(({ values }) => !differencesOnly || new Set(values.map((v) => String(v ?? "").toLowerCase())).size > 1);

  return (
    <section className="compare-tray" aria-label="Product comparison">
      <div className="compare-selection">
        <strong role="status">{products.length} of {comparisonLimit} selected</strong>
        <ul aria-label="Selected pieces">
          {products.map((product) => (
            <li key={product.id}>
              <button type="button" aria-label={`Remove ${product.name} from comparison`}
                onClick={() => onRemove(product.id)}>
                {product.name} <span aria-hidden="true">×</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      <button type="button" className="compare-open" disabled={products.length < 2}
        onClick={() => dialogRef.current?.showModal()}>
        Compare pieces
      </button>
      <dialog ref={dialogRef} className="compare-dialog" aria-labelledby="compare-title"
        onClose={() => setDifferencesOnly(false)}>
        <div className="compare-heading">
          <h2 id="compare-title">Compare pieces</h2>
          <button type="button" onClick={() => dialogRef.current?.close()}>Close</button>
        </div>
        <label className="compare-choice">
          <input type="checkbox" checked={differencesOnly} onChange={(event) => setDifferencesOnly(event.target.checked)} />
          Show only differences
        </label>
        <div className="compare-scroll" tabIndex={0} role="region" aria-label="Side-by-side product details">
          <table>
            <thead>
              <tr>
                <th scope="col">Feature</th>
                {products.map((p) => (
                  <th key={p.id} scope="col">
                    <button className="compare-piece" type="button" aria-label={`View ${p.name}`}
                      onClick={() => { dialogRef.current?.close(); onView(p); }}>
                      <img src={p.image} alt="" />
                      {p.name}
                    </button>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ label, values }) => (
                <tr key={label}>
                  <th scope="row">{label}</th>
                  {values.map((value, i) => <td key={products[i].id}>{value ?? "Not listed"}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length === 0 && <p role="status">These pieces match on all listed features.</p>}
      </dialog>
    </section>
  );
}
