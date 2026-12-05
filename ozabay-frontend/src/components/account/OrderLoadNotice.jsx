export default function OrderLoadNotice({ state, hasOrders, onRetry }) {
  if (state === "loading") {
    return <p role="status">{hasOrders ? "Updating your orders…" : "Loading your orders…"}</p>;
  }
  if (state === "error") {
    return (
      <div className="order-load-notice" role="status">
        <p>{hasOrders ? "Couldn’t refresh your orders. Showing the last update." : "Couldn’t load your orders."}</p>
        <button type="button" className="text-link" onClick={onRetry}>Try again</button>
      </div>
    );
  }
  return null;
}
