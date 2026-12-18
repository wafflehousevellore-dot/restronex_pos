export function uniqueTag(prefix = "e2e"): string {
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

export function buildSyntheticRestaurantData(tag: string) {
  return {
    ownerEmail: `pw.owner.${tag}@example.com`,
    cashierEmail: `pw.cashier.${tag}@example.com`,
    managerEmail: `pw.manager.${tag}@example.com`,
    waiterEmail: `pw.waiter.${tag}@example.com`,
    restaurantName: `PW Spice Kitchen ${tag}`,
    secondaryOrgName: `PW Second Org ${tag}`,
    primaryOutlet: {
      name: `Main Dining ${tag}`,
      address: "42 MG Road, Church Street",
      city: "Bengaluru",
      phone: "+919000001101",
    },
    secondaryOutlet: {
      name: `Express Kiosk ${tag}`,
      address: "88 Indiranagar 100ft Rd",
      city: "Bengaluru",
      phone: "+919000001102",
    },
    upiVpa: `pwbistro.${tag.replace(/[^a-z0-9]/gi, "")}@okaxis`,
    menu: {
      pizzaCategory: "Signature Pizzas",
      beverageCategory: "Craft Beverages",
      longItemName: "Artisan Wood-Fired Neapolitan Burrata Truffle Pizza Extra Large",
      unicodeItemName: "Masala Dosa நெய்",
      margheritaName: "Margherita Sourdough",
      coffeeName: "Filter Cold Brew",
    },
    inventory: {
      item1: {
        name: `Mozzarella ${tag}`,
        unit: "KG",
        threshold: 5,
        costPaise: 45000,
      },
      item2: {
        name: `Arabica Beans ${tag}`,
        unit: "KG",
        threshold: 2,
        costPaise: 62000,
      },
    },
    supplier: {
      name: `Fresh Dairy Co ${tag}`,
      phone: "9000002201",
      email: `supplier.${tag}@example.com`,
    },
    guest: {
      name: "Walk-in Diner",
      phone: "9000003301",
    },
  };
}
