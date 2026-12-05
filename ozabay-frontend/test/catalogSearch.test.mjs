import assert from "node:assert/strict";
import test from "node:test";
import { catalogStates, searchCatalog } from "../src/utils/catalogSearch.js";

const cup = { name: "Blue cup", category: "Ceramics", artisan: "Mira", craftState: "Rajasthan" };
const tray = { name: "Tray", description: "For a blue cup", craftState: " rajasthan " };
const box = { name: "Wooden box", category: "Home Décor", craftState: "Kerala" };
const scarf = { name: "Scarf" };
const catalog = Object.freeze([tray, box, scarf, cup]);

test("marketplace search matches state of origin together with maker, category and name", () => {
  assert.deepEqual(searchCatalog(catalog, " RAJASTHAN cup "), [cup, tray]);
  assert.deepEqual(searchCatalog(catalog, "rajasthan ceramics mira"), [cup]);
  assert.deepEqual(searchCatalog(catalog, "kerala decor"), [box]);
  assert.deepEqual(searchCatalog(catalog, "Kerala cup"), []);
});

test("names outrank descriptions and equal scores preserve listing order", () => {
  assert.deepEqual(searchCatalog(catalog, "blue cup"), [cup, tray]);
  assert.deepEqual(searchCatalog(catalog, "rajasthan"), [tray, cup]);
  assert.deepEqual(searchCatalog(catalog, " "), catalog);
});

test("state filter options ignore missing origins and combine equivalent spellings", () => {
  assert.deepEqual(catalogStates([cup, tray, box, scarf, { craftState: " " }]), [
    ["kerala", "Kerala"], ["rajasthan", "Rajasthan"],
  ]);
});
