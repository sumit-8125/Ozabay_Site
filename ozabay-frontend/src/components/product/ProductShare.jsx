import { useEffect, useRef, useState } from "react";
import { productShareUrl, shareProduct } from "../../utils/productShare.js";
import "./ProductShare.css";

export default function ProductShare({ product }) {
  const [result, setResult] = useState("");
  const linkInput = useRef(null);
  const url = productShareUrl(product, window.location.origin);

  useEffect(() => {
    if (result === "manual") {
      linkInput.current?.focus();
      linkInput.current?.select();
    }
  }, [result]);

  const share = async () => {
    setResult("sharing");
    setResult(await shareProduct(product, url));
  };

  const showAppLinks = result === "copied" || result === "manual";
  return (
    <div className="product-share">
      <button type="button" className="product-share__button" aria-label={`Share ${product.name}`}
        disabled={result === "sharing"} onClick={share}>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.7" strokeLinecap="round" aria-hidden="true" focusable="false">
          <path d="m8.8 10.6 6.4-3.7m-6.4 6.5 6.4 3.7" />
          <circle cx="6" cy="12" r="3" /><circle cx="18" cy="5.5" r="3" /><circle cx="18" cy="18.5" r="3" />
        </svg>
        Share
      </button>
      {showAppLinks && (
        <div className="product-share__apps" role="group" aria-label={`Share ${product.name} with an app`}>
          <a href={`https://wa.me/?text=${encodeURIComponent(product.name + "\n" + url)}`}
            target="_blank" rel="noopener noreferrer">WhatsApp</a>
          <a href={`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(product.name)}`}
            target="_blank" rel="noopener noreferrer">Telegram</a>
        </div>
      )}
      {result === "copied" && <small role="status">Link copied</small>}
      {result === "manual" && (
        <label>
          Copy this link
          <input ref={linkInput} type="url" readOnly value={url} onFocus={(event) => event.target.select()} />
        </label>
      )}
    </div>
  );
}
