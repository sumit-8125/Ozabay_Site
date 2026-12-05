import React from "react";

export default function OrderLoadNotice({ loading = false, error = "", onRetry }) {
  if (loading) return <p role="status" className="order-load-notice">Loading your orders…</p>;
  if (!error) return null;
  return (
    <div role="alert" className="order-load-notice order-load-notice--error">
      <span>{error}</span>
      {typeof onRetry === "function" && <button type="button" onClick={onRetry}>Try again</button>}
    </div>
  );
}
