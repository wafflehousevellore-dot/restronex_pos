/** What a person says must give the right dish of the menu, or a question, never a wrong dish. */
import assert from "node:assert/strict";
import { matchSpeech, toLatin } from "../src/lib/voice/match";
import { describeCartChange } from "../src/lib/voice/phrases";

const names = [
  "Margherita Pizza", "Farmhouse Pizza", "Veg Pizza", "Veg Pizza Supreme", "Masala Dosa", "Plain Dosa", "Ghee Roast Dosa",
  "Chicken 65", "Chicken Biryani (Half)", "Chicken Biryani (Full)", "Mutton Biryani", "Paneer Butter Masala", "Filter Coffee",
  "Cold Coffee", "Fish and Chips", "7 Up", "Idli", "Egg Fried Rice", "Veg Fried Rice", "Gulab Jamun", "Lime Soda", "Tea", "Coca Cola",
];
const menu = names.map((name, i) => ({ id: `m${i}`, name }));
let passed = 0;
const failed: string[] = [];
function say(heard: string | string[], expected: string, on = menu) {
  const got = matchSpeech([heard].flat(), on)
    .map((m) =>
      m.kind === "match" ? `${m.remove ? "-" : ""}${m.quantity}x${m.dish.name}`
      : m.kind === "ask" ? `?${m.quantity}:${m.options.map((o) => o.name).sort().join("|")}`
      : m.kind
    )
    .join(" + ");
  if (got === expected) passed++;
  else failed.push(`"${heard}" gave ${got}, expected ${expected}`);
}

// English and Indian English
say("margherita pizza", "1xMargherita Pizza");
say("Add two Margarita pizzas please", "2xMargherita Pizza");
say("margarita", "1xMargherita Pizza");
say("masala dosa", "1xMasala Dosa");
say("three masala dosa", "3xMasala Dosa");
say("masala dosa quantity four", "4xMasala Dosa");
say("give me 2 filter coffee", "2xFilter Coffee");
say("paneer butter masala", "1xPaneer Butter Masala");
say("panir butter masala", "1xPaneer Butter Masala");
say("mutton biriyani", "1xMutton Biryani");
say("goolab jamoon", "1xGulab Jamun");
say("I want one idly", "1xIdli");
say("coca-cola", "1xCoca Cola");
say("cocacola", "1xCoca Cola");
// A number that belongs to the name
say("chicken 65", "1xChicken 65");
say("chicken sixty five", "none");
say("two chicken 65", "2xChicken 65");
say("seven up", "1x7 Up");
say("2 seven up", "2x7 Up");
// A name inside a longer name
say("veg pizza", "1xVeg Pizza");
say("veg pizza supreme", "1xVeg Pizza Supreme");
// Unclear: ask
say("pizza", "?1:Farmhouse Pizza|Margherita Pizza|Veg Pizza|Veg Pizza Supreme");
say("two coffee", "?2:Cold Coffee|Filter Coffee");
say("chicken biryani", "?1:Chicken Biryani (Full)|Chicken Biryani (Half)");
say("chicken biryani full", "1xChicken Biryani (Full)");
// The answer to that question, among the dishes offered
say("the half one", "1xChicken Biryani (Half)", menu.filter((m) => m.name.startsWith("Chicken Biryani")));
// Not on the menu: nothing, and never the nearest dish
say("burger", "none");
say("prawn biryani", "none");
say("chicken pizza", "none");
say("egg pizza", "none");
say("hello how are you today", "none");
say("", "none");
// Several dishes
say("two masala dosa and one filter coffee", "2xMasala Dosa + 1xFilter Coffee");
say("fish and chips", "1xFish and Chips");
say("tea, idli and lime soda", "1xTea + 1xIdli + 1xLime Soda");
say("remove tea and idli", "-1xTea + -1xIdli");
// Taking off
say("remove masala dosa", "-1xMasala Dosa");
say("cancel two tea", "-2xTea");
// Never an order or a payment
say("place order", "checkout");
say("pay by cash", "checkout");
say("confirm the order", "checkout");
// The recogniser's second reading is the right one
say(["my salad oh sir", "masala dosa"], "1xMasala Dosa");
// Tamil
say("மசாலா தோசை", "1xMasala Dosa");
say("இரண்டு மசாலா தோசை", "2xMasala Dosa");
say("மூன்று இட்லி", "3xIdli");
say("சிக்கன் 65", "1xChicken 65");
say("பில்டர் காபி", "1xFilter Coffee");
say("மட்டன் பிரியாணி", "1xMutton Biryani");
say("ஒரு டீ மற்றும் இரண்டு இட்லி", "1xTea + 2xIdli");
say("மசாலா தோசை நீக்கு", "-1xMasala Dosa");
say("மார்கெரிட்டா பீட்சா", "1xMargherita Pizza");
// Hindi
say("दो मसाला डोसा", "2xMasala Dosa");
say("पनीर बटर मसाला", "1xPaneer Butter Masala");
say("इडली दो", "1xIdli");
say("मटन बिरयानी", "1xMutton Biryani");
// Dishes named in Tamil
say("மசாலா தோசை", "1xமசாலா தோசை", [{ id: "t1", name: "மசாலா தோசை" }, { id: "t2", name: "இட்லி" }]);
say("two masala dosa", "2xமசாலா தோசை", [{ id: "t1", name: "மசாலா தோசை" }, { id: "t2", name: "இட்லி" }]);

assert.equal(toLatin("இட்லி"), "itli");
const line = (cartItemId: string, name: string, quantity: number) => ({ cartItemId, name, quantity });
const one = [line("a", "Margarita Pizza", 1)];
assert.equal(describeCartChange([], one, "en-IN"), "Margarita Pizza selected.");
assert.equal(describeCartChange(one, [line("a", "Margarita Pizza", 2)], "en-IN"), "Margarita Pizza, quantity two.");
assert.equal(describeCartChange(one, [], "en-IN"), "Margarita Pizza removed.");
assert.equal(describeCartChange(one, one, "en-IN"), null);
assert.match(describeCartChange([], one, "ta-IN")!, /Margarita Pizza தேர்வு/);
passed += 6;

// Every dish of a big menu must be found by its own name, and matching must be quick
const kinds = ["Paneer", "Chicken", "Mutton", "Veg", "Egg", "Fish", "Prawn", "Mushroom", "Corn", "Gobi"];
const dishes = ["Biryani", "Fried Rice", "Noodles", "Tikka", "Kebab", "Roll", "Curry", "Pizza", "Burger", "Soup", "Manchurian", "65", "Wrap", "Pasta", "Momos", "Pakoda", "Korma", "Pulao", "Kothu Parotta", "Sandwich"];
const big = kinds.flatMap((k) => dishes.map((d) => ({ id: `${k}${d}`, name: `${k} ${d}` })));
const times: number[] = [];
for (const dish of big) {
  const t = performance.now();
  const [m] = matchSpeech([dish.name.toLowerCase()], big);
  times.push(performance.now() - t);
  if (m.kind === "match" && m.dish.id === dish.id) passed++;
  else failed.push(`big menu: "${dish.name}" gave ${JSON.stringify(m).slice(0, 120)}`);
}
times.sort((a, b) => a - b);
failed.forEach((f) => console.log(`  [FAIL] ${f}`));
console.log(`VOICE_MATCH ${failed.length ? "FAILED" : "PASSED"}: ${passed} passed, ${failed.length} failed; P95 ${times[Math.floor(times.length * 0.95)].toFixed(1)} ms with ${big.length} dishes`);
process.exit(failed.length ? 1 : 0);
