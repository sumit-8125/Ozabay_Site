import assert from "node:assert/strict";
import test from "node:test";
import { productShareKey, productShareUrl, shareProduct } from "../src/utils/productShare.js";

const bowl = { id: "vendor-123", name: "Blue bowl" };
const url = "https://shop.example/?product=vendor-123";

test("public links contain only product key and survive regional catalogue reordering", () => {
  assert.equal(productShareUrl(bowl, "https://shop.example/account?session=private#favorites"), url);
  const edit = { id: 1000, regional: true, state: "Arunachal Pradesh", craft: "Cane & Bamboo" };
  const link = new URL(productShareUrl(edit, "https://shop.example"));
  assert.equal(link.searchParams.get("product"), productShareKey({ ...edit, id: 9999 }));
  assert.notEqual(productShareKey(edit), productShareKey({ ...edit, state: "Assam" }));
});

test("native sharing receives title and link, and cancellation does not write clipboard", async () => {
  const shared = [];
  const browser = { share: async (data) => shared.push(data) };
  assert.equal(await shareProduct(bowl, url, browser), "shared");
  assert.deepEqual(shared, [{ title: bowl.name, text: bowl.name, url }]);
  const copied = [];
  browser.clipboard = { writeText: async (text) => copied.push(text) };
  browser.share = async () => { throw new DOMException("Cancelled", "AbortError"); };
  assert.equal(await shareProduct(bowl, url, browser), "cancelled");
  assert.deepEqual(copied, []);
});

test("unsupported or blocked sharing falls back to clipboard, then manual copying", async () => {
  const copied = [];
  const clipboard = { writeText: async (text) => copied.push(text) };
  const denied = async () => { throw new DOMException("Denied", "NotAllowedError"); };
  assert.equal(await shareProduct(bowl, url, { clipboard }), "copied");
  assert.equal(await shareProduct(bowl, url, { share: denied, clipboard }), "copied");
  assert.deepEqual(copied, [url, url]);
  assert.equal(await shareProduct(bowl, url, { clipboard: { writeText: denied } }), "manual");
  assert.equal(await shareProduct(bowl, url, {}), "manual");
});
