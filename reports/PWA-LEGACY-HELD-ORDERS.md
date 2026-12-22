# Held orders from before the app update

## Short answer
- **How many real orders are affected: not known (BLOCKED).** Held orders exist only in the browser of the device where someone pressed Hold. They are not in the database, so they cannot be counted from here. Each till has to be checked; see "Check a device".
- **Nothing is deleted.** An old order that cannot be safely assigned stays stored on its device, exactly as it was.
- **It cannot be opened in the app.** POS shows only how many are hidden. Getting one back needs a computer and care, so the best plan is to have none left before the update.

## Before the update goes live
Ask every restaurant to **resume and finish, or re-enter, every held order** on every device, including staff phones. This matters most for restaurants with more than one outlet.

## Which old orders move by themselves
An old order moves to a restaurant only when both are certain:
1. **The restaurant:** every item in the order is on that restaurant's current menu. Item IDs are never shared between restaurants.
2. **The outlet:** the order has a table that belongs to that restaurant, or it has no table and the restaurant has only one outlet.

## Which stay hidden, and how to free them

| Old order | Why it is not safe to assign | What frees it |
|---|---|---|
| Takeaway or delivery, restaurant with several outlets | Nothing says which outlet it came from | Re-enter it. It moves by itself only if the restaurant goes down to one outlet |
| Any order without a table, opened from the staff POS page | That page does not know whether the restaurant has other outlets | The owner opens POS once on that device (one-outlet restaurants) |
| An item has been deleted, or switched off in the menu | The restaurant is no longer proven | Switch the item on again, then open POS. A deleted item cannot be proven: re-enter the order |
| The table has been deleted | The outlet is no longer proven | Re-enter it |
| Belongs to another restaurant that uses the device | It is not this restaurant's | That restaurant signs in and opens POS |
| Items from two restaurants, or no items | No single owner | Not a usable bill |
| Saved data is damaged and cannot be read | Nothing can be proven. **These are not included in the number POS shows** | Kept as it is; a developer has to look at it |

## Evidence
`scripts/test-held-orders.ts` puts one order of each kind in storage and checks that:
- only provable orders move, to the right outlet;
- every other order is still stored, compared character by character;
- another restaurant gets its own order when it signs in, and an order moves once its item is switched on again;
- orders that were copied but not yet removed are not added twice;
- nothing is lost when the browser's storage is full or the data is damaged.

The browser test `tests/e2e/pos/held-orders.spec.ts` repeats the main case with two real test restaurants. These are made-up orders, not customers' orders.

## Check a device
On a computer, open POS in Chrome, press F12, choose **Console** and paste this. It only reads, and it leaves out customer names and phone numbers.

```js
(() => {
  const raw = localStorage.getItem("restronex_pos_held_orders");
  if (!raw) return "No old held orders on this device.";
  try {
    console.table(JSON.parse(raw).map((o) => ({
      type: o.orderType, table: o.tableName, heldAt: o.heldAt, total: (o.totalPaise ?? 0) / 100,
      items: (o.cart ?? []).map((i) => `${i.quantity} x ${i.name}`).join(", "),
    })));
  } catch { return "Old held orders are stored but damaged. Do not clear this browser."; }
})();
```

After the update this lists only the orders that stayed hidden. A phone has to be connected to a computer with Chrome's remote debugging for this check.

## Take care
- **Do not clear browsing data** on a till that shows hidden orders. That deletes them for good, and no copy exists anywhere else.
- Old orders can hold customers' names and phone numbers. Do not send screenshots or copies of the raw data by chat or email.
- An installed app on an iPhone has its own storage. Orders held in Safari stay in Safari.
- **If the app release is rolled back,** the older version cannot see orders held or moved under the new one. They stay stored and come back when the new version returns. Finish held orders before a rollback too.
