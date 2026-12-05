export function productShareKey(product) {
  // Regional catalogue IDs are assigned by array position. Keep their links
  // tied to the state and craft even if the atlas is reordered.
  return product.regional ? `craft:${product.state}/${product.craft}` : String(product.id);
}

export function productShareUrl(product, origin) {
  const url = new URL("/", origin);
  url.searchParams.set("product", productShareKey(product));
  return url.href;
}

export async function shareProduct(product, url, browser = navigator) {
  const data = { title: product.name, text: product.name, url };
  try {
    if (browser.share && (!browser.canShare || browser.canShare(data))) {
      await browser.share(data);
      return "shared";
    }
  } catch (error) {
    if (error?.name === "AbortError") return "cancelled";
  }
  try {
    if (browser.clipboard?.writeText) {
      await browser.clipboard.writeText(url);
      return "copied";
    }
  } catch {
    // The link can still be selected when clipboard access is blocked.
  }
  return "manual";
}
