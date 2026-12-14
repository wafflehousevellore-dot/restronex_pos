export const brand = {
  name: "RestroNex",
  tagline: "Restaurant POS Software for Modern India",
  description: "The all-in-one restaurant POS platform for billing, KOT/KDS, inventory, and growth — built for restaurants, cafes, QSRs, and cloud kitchens.",
  logoText: "RestroNex",
  colors: {
    primary: "#D93627",
    primaryHover: "#C52F23",
    accent: "#F2A23A",
    accentHover: "#E08E26",
    accentLight: "#FDF2F0",
    accentText: "#D93627",
    text: "#202329",
    success: "#269B62",
    warning: "#D99527",
    destructive: "#D94242",
    muted: "#666B74",
    border: "#E5E7EA",
    background: "#F5F6F7",
    card: "#FFFFFF",
  },
  contact: {
    email: "restronexpos@gmail.com",
    phone: "+91 9513008467",
    whatsapp: "+91 9513008467",
    telUrl: "tel:+919513008467",
    whatsappUrl: "https://wa.me/919513008467",
    mailtoUrl: "mailto:restronexpos@gmail.com",
    address: "Virupachipuram, Vellore, Tamil Nadu 632002",
    supportEmail: "restronexpos@gmail.com",
  },
  social: {
    twitter: "https://twitter.com",
    linkedin: "https://linkedin.com",
    instagram: "https://instagram.com",
  },
  meta: {
    keywords: "restaurant POS, POS software India, restaurant billing software, KOT, KDS, inventory management",
  },
} as const;

export const navLinks = [
  { label: "Product", href: "/poss" },
  {
    label: "Features", href: "/features", children: [
      { label: "POS & Billing", href: "/features/pos" },
      { label: "Table & Floor Plan", href: "/features/table-management" },
      { label: "QR Contactless Order", href: "/features/qr-ordering" },
      { label: "Waiter Ordering", href: "/features/waiter-ordering" },
      { label: "Kitchen Display (KDS)", href: "/features/kitchen-display" },
      { label: "Universal Menu", href: "/features/menu-management" },
      { label: "Inventory & Recipes", href: "/features/inventory" },
      { label: "Purchase Management", href: "/features/purchase-management" },
      { label: "CRM & Loyalty", href: "/features/crm-loyalty" },
      { label: "Reports & Analytics", href: "/features/reports" },
      { label: "Multi-Outlet Chain", href: "/features/multi-outlet" },
      { label: "Thermal & BT Printers", href: "/features/printers" },
      { label: "WhatsApp Invoices", href: "/features/whatsapp-invoices" },
      { label: "Staff & Permissions", href: "/features/staff-management" },
      { label: "Integrations Hub", href: "/features/integrations" },
    ]
  },
  { label: "Pricing", href: "/pricing" },
  {
    label: "Contact", href: "/contact", children: [
      { label: "Book a Live Demo", href: "/book-demo" },
      { label: "Contact Sales & Support", href: "/contact" },
      { label: "Restaurant Solutions", href: "/solutions" },
      { label: "Integrations Directory", href: "/integrations" },
    ]
  },
] as const;

// POS platform editions — device / deployment variants
export const posEditions = [
  { id: "electron", name: "Electron", subtitle: "Cloud POS — any system", priceLabel: "Works with any device", inventory: "Full", reports: "Full (90+)", purchaseManager: true, multiOutlet: true, ideal: "Growing chains" },
  { id: "local", name: "Local", subtitle: "On-premise billing", priceLabel: "Data on local device", inventory: "Offline only", reports: "Full", purchaseManager: true, multiOutlet: true, ideal: "Single-site with flaky net" },
  { id: "android", name: "Android", subtitle: "Phone/tablet POS", priceLabel: "Standard menu only", inventory: "Via connector", reports: "Limited", purchaseManager: true, multiOutlet: false, ideal: "Food trucks, stalls" },
  { id: "lite", name: "Lite", subtitle: "Billing only", priceLabel: "Data on device", inventory: "Not available", reports: "Limited", purchaseManager: false, multiOutlet: false, ideal: "Pop-ups, trial" },
] as const;

export const pricingPlans = [
  {
    id: "starter",
    slug: "starter",
    name: "Starter",
    tagline: "For single outlets starting out",
    priceMonthly: 99,
    priceAnnual: 990,
    priceYearlyPerOutlet: 990,
    gstNote: "+18% GST",
    builds: ["electron", "local", "android", "lite"] as const,
    marketplaceIncluded: 0,
    maxOutlets: 1,
    maxUsers: 5,
    features: ["1 Outlet", "5 Staff accounts", "Core POS billing", "Menu & category management", "Basic order operations", "Essential reports", "Basic restaurant settings"],
    highlighted: false,
    cta: "Get Started",
  },
  {
    id: "growth",
    slug: "growth",
    name: "Growth",
    tagline: "Most popular for growing outlets",
    priceMonthly: 199,
    priceAnnual: 1990,
    priceYearlyPerOutlet: 1990,
    gstNote: "+18% GST",
    builds: ["electron", "local"] as const,
    marketplaceIncluded: 5,
    maxOutlets: 5,
    maxUsers: 25,
    features: ["Up to 5 Outlets", "25 Staff accounts", "Core POS billing", "Menu & category management", "Outlet management", "Inventory functionality", "Advanced reports", "Staff & outlet permissions"],
    highlighted: true,
    cta: "Get Started",
  },
  {
    id: "business",
    slug: "business",
    name: "Business",
    tagline: "Multi-outlet restaurant operations",
    priceMonthly: 299,
    priceAnnual: 2990,
    priceYearlyPerOutlet: 2990,
    gstNote: "+18% GST",
    builds: ["electron", "local"] as const,
    marketplaceIncluded: 999,
    maxOutlets: 50,
    maxUsers: 200,
    features: ["Multi-outlet restaurant operations", "Centralized management", "Consolidated chain reports", "Advanced inventory & recipe costing", "Outlet-specific settings & permissions", "Up to 200 staff accounts", "Priority business support"],
    highlighted: false,
    cta: "Get Started",
  },
];

export const pricingComparison = {
  headers: ["", "Starter", "Growth", "Business"],
  rows: [
    { feature: "Cloud POS & Counter Billing", values: [true, true, true] },
    { feature: "Menu & Pricing Customization", values: [true, true, true] },
    { feature: "Multi-Outlet Support", values: ["1 Outlet", "Up to 5 Outlets", "Up to 50 Outlets"] },
    { feature: "Staff Accounts & RBAC", values: ["5 Staff", "25 Staff", "200 Staff"] },
    { feature: "Table & Floor Plan Management", values: [false, true, true] },
    { feature: "Contactless QR Table Ordering", values: [false, true, true] },
    { feature: "Kitchen Display System (KDS)", values: [false, true, true] },
    { feature: "Inventory & Recipe Costing", values: [false, true, true] },
    { feature: "Purchase Orders & Supplier Tracking", values: [false, true, true] },
    { feature: "Bluetooth & Thermal Printer Management", values: ["1 Counter Printer", "Multi-Printer Routing", "Multi-Printer Routing"] },
    { feature: "Automated WhatsApp Invoices", values: [false, "Included", "Included"] },
    { feature: "Day-End Register Reconciliation", values: [true, true, true] },
    { feature: "Sales & Category Reports", values: ["Standard", "Advanced", "Consolidated Chain"] },
    { feature: "Multi-Terminal Billing", values: [true, true, true] },
    { feature: "Customer Loyalty & CRM", values: [false, true, true] },
    { feature: "Platform Support", values: ["Standard Helpdesk", "Priority Support", "Dedicated Account Manager"] },
  ],
} as const;

export const marketplaceServices = {
  crm: ["Loyalty Wallet", "Customer CRM", "Feedback QR", "WhatsApp Notifications", "CRM Insights"],
  analytics: ["Sales by Category", "Hourly Sales Heatmap", "Day-End Reconciliation", "Item Profitability", "Outlet Comparison"],
  service: ["Table Floor Plan", "QR Ordering", "Kitchen Display (KDS)", "Token Queue Display", "Cashier Shifts"],
  operations: ["Recipe Stock Deduction", "Purchase Orders", "Supplier Price Comparison", "Thermal Printing", "Centralized Push"],
} as const;

export const softwareScreenshots = [
  {
    title: "Fast Touch POS & 80mm Thermal Printing",
    badge: "Billing Terminal",
    desc: "3-click counter & table billing with modifier selection, CGST/SGST paise precision, and instant 80mm/58mm thermal receipt printing.",
    image: "/images/screenshots/pos-desktop-light.png",
    alt: "RestroNex POS billing terminal displaying product categories, cart summary, and Cash/UPI/Card settlement controls",
    href: "/features/pos",
  },
  {
    title: "Live Kitchen Display (KDS) & KOT Routing",
    badge: "Kitchen Operations",
    desc: "Color-coded KOT cards, station-wise prep timers, one-tap Accept/Ready bump controls, and direct LAN thermal KOT printing.",
    image: "/images/screenshots/kitchen-desktop-dark.png",
    alt: "RestroNex Kitchen Display System in dark mode showing active KOT cards and station filters",
    href: "/features/kitchen-display",
  },
  {
    title: "Inventory, Stock Valuation & Purchases",
    badge: "Stock & BOM Control",
    desc: "Real-time stock valuation, low-stock alerts, branch stock transfers, bulk stock sales, and vendor purchase orders.",
    image: "/images/screenshots/inventory-desktop-light.png",
    alt: "RestroNex Inventory & Recipe Management screen showing stock valuation, low-stock alerts, and purchase inward controls",
    href: "/features/inventory",
  },
  {
    title: "Multi-Outlet Owner Dashboard & Analytics",
    badge: "Owner Dashboard",
    desc: "Consolidated or per-outlet revenue tracking, order counts, date-range filters, and day-end settlement visibility.",
    image: "/images/screenshots/dashboard-desktop-light.png",
    alt: "RestroNex Owner Dashboard showing consolidated outlet analytics and date-range filters",
    href: "/features/reports",
  },
] as const;
