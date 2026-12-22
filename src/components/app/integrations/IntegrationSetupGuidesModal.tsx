"use client";

import React, { useState } from "react";
import {
  X,
  CreditCard,
  MessageSquare,
  Printer,
  ShoppingBag,
  FileSpreadsheet,
  CheckCircle2,
  Copy,
  ExternalLink,
  ChevronRight,
  ChevronLeft,
  AlertTriangle,
  ShieldCheck,
  HelpCircle,
  Sparkles,
  Zap,
} from "lucide-react";

export type GuideKey = "razorpay" | "whatsapp" | "printer" | "swiggy" | "zomato" | "aggregators" | "accounting";

export interface GuideStep {
  num: number;
  title: string;
  body: string;
  tip?: string;
  warning?: string;
  code?: string;
  codeLabel?: string;
  actionText?: string;
  actionUrl?: string;
  providerKey?: string;
}

export interface GuideData {
  title: string;
  subtitle: string;
  icon: any;
  color: string;
  bgColor: string;
  totalSteps: number;
  prerequisites: string[];
  steps: GuideStep[];
  troubleshooting: { q: string; a: string }[];
}

interface SetupGuideProps {
  initialGuide?: GuideKey;
  isOpen: boolean;
  onClose: () => void;
  onOpenConfigure?: (provider: string) => void;
  domainUrl?: string;
}

export default function IntegrationSetupGuidesModal({
  initialGuide = "razorpay",
  isOpen,
  onClose,
  onOpenConfigure,
  domainUrl,
}: SetupGuideProps) {
  const [activeGuide, setActiveGuide] = useState<GuideKey>(initialGuide);
  const [currentStep, setCurrentStep] = useState<number>(1);
  const [copiedText, setCopiedText] = useState<string | null>(null);

  if (!isOpen) return null;

  const origin = domainUrl || (typeof window !== "undefined" ? window.location.origin : "https://www.restronexpos.com");

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedText(label);
    setTimeout(() => setCopiedText(null), 2500);
  };

  const guides: Record<GuideKey, GuideData> = {
    razorpay: {
      title: "Razorpay Payment Gateway Setup",
      subtitle: "Accept Cards, NetBanking, UPI & Wallets with automated server-side reconciliation",
      icon: CreditCard,
      color: "text-primary",
      bgColor: "bg-success/10 border-success/30",
      totalSteps: 9,
      prerequisites: [
        "Active Registered Business / Merchant entity in India",
        "Completed Razorpay Business KYC and Bank Account Verification",
        "Owner permissions on both Razorpay and RestroNex",
      ],
      steps: [
        {
          num: 1,
          title: "Create Razorpay Account & Complete KYC",
          body: "Sign up at dashboard.razorpay.com using your business credentials. Complete your corporate / proprietorship KYC and link your verified current bank account for automated T+1 settlements.",
          tip: "Razorpay automatically verifies GSTIN and bank penny-drop within 24-48 business hours.",
        },
        {
          num: 2,
          title: "Navigate to API Keys in Razorpay Dashboard",
          body: "Log in to your Razorpay Dashboard. From the left sidebar, navigate to Settings → API Keys. Ensure you switch the top bar toggle to 'Live Mode'.",
          tip: "Never generate keys in Test Mode for live customer payments.",
        },
        {
          num: 3,
          title: "Generate Live Key ID & Key Secret",
          body: "Click 'Generate Key'. Razorpay will display your Key ID (e.g. rzp_live_xxxxxxxxxxxx) and Key Secret (a 24-character cryptographic token). Copy both immediately.",
          warning: "Razorpay displays the Key Secret only once upon generation. Store it securely.",
        },
        {
          num: 4,
          title: "Paste Credentials into RestroNex Settings",
          body: "Open RestroNex POS Integrations Hub → Razorpay → Configure. Paste your Key ID and Key Secret. RestroNex automatically encrypts the secret on the server using AES-256-GCM.",
          actionText: "Configure Razorpay Now",
          providerKey: "razorpay",
        },
        {
          num: 5,
          title: "Configure Webhooks in Razorpay Dashboard",
          body: "In Razorpay Dashboard, navigate to Settings → Webhooks → Add New Webhook. In the Webhook URL field, paste your restaurant's dedicated production webhook URL.",
          code: `${origin}/api/webhooks/razorpay`,
          codeLabel: "Razorpay Webhook URL",
        },
        {
          num: 6,
          title: "Select Required Webhook Events",
          body: "Under Active Events in Razorpay, select: payment.captured, payment.failed, and order.paid. These allow RestroNex to verify settlement status instantly without customer page reloads.",
          tip: "Selecting only required events prevents unnecessary server traffic and ensures fastest webhook delivery.",
        },
        {
          num: 7,
          title: "Set Webhook Secret & Enter in RestroNex",
          body: "Enter a high-entropy secret in Razorpay's 'Secret' field (e.g. a random 32-character string). Copy this secret and paste it into RestroNex's 'Webhook Signing Secret' field. RestroNex uses this to cryptographically verify HMAC-SHA256 signatures on every incoming event.",
        },
        {
          num: 8,
          title: "Verify Connection with Micro-Transaction",
          body: "Click 'Test Connection' or initiate a ₹1 live payment via RestroNex contactless QR. Verify that the order transitions automatically to PAID in POS billing terminal.",
          tip: "You can issue an instant full refund for the ₹1 test payment directly from the RestroNex Payments tab.",
        },
        {
          num: 9,
          title: "Enable Razorpay on POS Checkout Screen",
          body: "Toggle 'Enable Online Payments' in RestroNex settings. Cashiers and self-order table QR menus can now accept Razorpay payments seamlessly.",
        },
      ],
      troubleshooting: [
        {
          q: "Error: 401 Authentication Failed when saving keys",
          a: "Verify that you copied the Key Secret accurately without extra spaces, and confirm that your Razorpay account is in Live Mode.",
        },
        {
          q: "Payments succeed on customer phone but remain pending in POS",
          a: "Confirm your Webhook URL is set to https://<domain>/api/webhooks/razorpay and that your Webhook Signing Secret in RestroNex matches Razorpay exactly.",
        },
      ],
    },

    whatsapp: {
      title: "Meta WhatsApp Business API Setup",
      subtitle: "Official Meta Cloud API integration for automated digital receipts and customer notifications",
      icon: MessageSquare,
      color: "text-success",
      bgColor: "bg-success/10 border-success/30",
      totalSteps: 10,
      prerequisites: [
        "A dedicated business phone number NOT currently registered on personal WhatsApp app",
        "Meta Business Manager account (business.facebook.com)",
        "Meta for Developers account (developers.facebook.com)",
      ],
      steps: [
        {
          num: 1,
          title: "Create a Meta Business Manager Account",
          body: "Visit business.facebook.com. Create a Business Manager account for your restaurant and verify your official business name and email address.",
          tip: "Completing Meta Business Verification grants unlimited daily messaging tiers.",
        },
        {
          num: 2,
          title: "Set up a Meta Developer App for WhatsApp",
          body: "Go to developers.facebook.com → My Apps → Create App. Select 'Other' → 'Business' as the app type. Add the 'WhatsApp' product to your app.",
        },
        {
          num: 3,
          title: "Add Restaurant Phone Number to WhatsApp API",
          body: "Under WhatsApp → API Setup, click 'Add Phone Number'. Enter your restaurant's billing desk or official mobile number. Complete OTP verification via SMS or voice call.",
          warning: "If this number is currently used on the WhatsApp mobile app, you must delete the WhatsApp account from mobile settings first to release it for Cloud API.",
        },
        {
          num: 4,
          title: "Generate Permanent System User Access Token",
          body: "In Meta Business Settings → Users → System Users, create an Admin System User. Assign the WhatsApp app with full 'whatsapp_business_messaging' and 'whatsapp_business_management' permissions. Generate a permanent token.",
          tip: "Never use the 24-hour temporary token from API Setup for production billing.",
        },
        {
          num: 5,
          title: "Copy Phone Number ID, WABA ID & Token into RestroNex",
          body: "From WhatsApp API Setup, copy your 'Phone Number ID' and 'WhatsApp Business Account ID (WABA ID)'. Paste them along with your Permanent System User Token into RestroNex WhatsApp Settings.",
          actionText: "Configure WhatsApp Settings",
          providerKey: "whatsapp",
        },
        {
          num: 6,
          title: "Configure Webhook in Meta Developer Portal",
          body: "In your Meta Developer App, go to WhatsApp → Configuration. Click 'Edit' under Webhook. Enter your RestroNex webhook URL and set your Webhook Verify Token.",
          code: `${origin}/api/webhooks/whatsapp`,
          codeLabel: "WhatsApp Webhook Callback URL",
        },
        {
          num: 7,
          title: "Verify Webhook & Subscribe to 'messages' Field",
          body: "Click 'Verify and Save' in Meta. Once verified, click 'Manage Webhook Fields' and subscribe to 'messages'. This allows RestroNex to track message delivery and read receipts in real time.",
        },
        {
          num: 8,
          title: "Submit Message Templates for Approval",
          body: "In WhatsApp Manager → Message Templates, submit your transaction receipt template (Category: UTILITY). RestroNex provides pre-approved template structures for bills, KOTs, and table confirmations.",
          tip: "Utility templates are approved by Meta AI within 1-5 minutes and enjoy the lowest per-message Meta rates.",
        },
        {
          num: 9,
          title: "Send Live Test Message to Your Phone",
          body: "In RestroNex WhatsApp Settings, enter your personal mobile number (with country code, e.g. +91 98765 43210) and click 'Send Test Message'. Confirm physical message delivery on your phone.",
        },
        {
          num: 10,
          title: "Enable Automated Bill Sharing on Checkout",
          body: "Toggle 'Auto-Send WhatsApp Invoice on Paid Orders'. Every time an order is settled at the POS counter or table, a branded PDF bill is automatically dispatched to the customer's mobile number.",
        },
      ],
      troubleshooting: [
        {
          q: "Error: (#100) Param to must be a valid WhatsApp user",
          a: "Ensure the customer mobile number includes the country code without plus signs or spaces (e.g. 919876543210 for India).",
        },
        {
          q: "Messages fail with 'User Token Expired'",
          a: "You generated a temporary 24-hour developer token instead of a Permanent System User Token. Follow Step 4 to generate a permanent token.",
        },
      ],
    },

    printer: {
      title: "Thermal Receipt & Kitchen KOT Printer Setup",
      subtitle: "ESC/POS 80mm & 58mm high-speed printing across Network LAN, USB, and Bluetooth",
      icon: Printer,
      color: "text-info",
      bgColor: "bg-info/10 border-info/30",
      totalSteps: 10,
      prerequisites: [
        "ESC/POS compatible thermal receipt printer (e.g. Epson, Star, TVS, NGX, Everycom, Retsol)",
        "Standard thermal paper roll (80mm standard or 58mm compact)",
        "Local network router / Wi-Fi network (for LAN printers) or USB cable / Bluetooth device",
      ],
      steps: [
        {
          num: 1,
          title: "Choose Printer Connection Interface",
          body: "RestroNex supports 3 hardware interfaces: (1) Network LAN/Ethernet (recommended for multi-station kitchens), (2) Direct USB via browser WebUSB, (3) Bluetooth for mobile billing terminals.",
        },
        {
          num: 2,
          title: "For Network LAN: Print Self-Test Slip for IP",
          body: "Connect your thermal printer to your restaurant Wi-Fi router via Ethernet cable. Turn off the printer, hold down the 'FEED' button, turn on the power switch, and release after 2 seconds. The printer will print a self-test diagnostic slip displaying its current IP address (e.g. 192.168.1.100).",
          tip: "Set a static IP or DHCP IP reservation in your router so the printer IP never changes.",
        },
        {
          num: 3,
          title: "For USB Printers: Connect & Authorize WebUSB",
          body: "Plug the printer into your POS terminal via USB cable. In Google Chrome or RestroNex Desktop app, click 'Add USB Printer' and grant browser WebUSB access to the device.",
        },
        {
          num: 4,
          title: "For Bluetooth Printers: Pair in OS Settings",
          body: "Turn on the Bluetooth printer. In your device Settings → Bluetooth, pair with the printer (default PIN: 0000 or 1234). Then click 'Discover Bluetooth' in RestroNex.",
        },
        {
          num: 5,
          title: "Select Paper Size (80mm vs 58mm)",
          body: "Select 80mm (3-inch, standard 48-character bill with full item descriptions and tax breakdown) or 58mm (2-inch, compact 32-character slip). RestroNex formats ESC/POS commands dynamically for exact width.",
        },
        {
          num: 6,
          title: "Assign Printer Station Role",
          body: "Assign the printer to its designated role: (1) Main Billing Counter, (2) Kitchen Station 1 (Hot Food KOT), (3) Kitchen Station 2 (Cold Food / Bar KOT). RestroNex automatically splits multi-item orders to their assigned kitchen stations.",
          actionText: "Configure Printers in RestroNex",
          providerKey: "printer",
        },
        {
          num: 7,
          title: "Configure IP Address & RAW Port (9100)",
          body: "Enter the printer's local IP address and raw socket port (default standard: 9100). For USB devices, select the vendor device ID from the dropdown.",
        },
        {
          num: 8,
          title: "Customize Receipt Header & Footer",
          body: "Configure restaurant header text, registered GSTIN, FSSAI license number, address, table number, cashier name, and custom thank-you footer message.",
        },
        {
          num: 9,
          title: "Click 'Test Print' to Verify Physical Printing",
          body: "Click 'Test Print' in RestroNex. The printer should immediately feed, print a diagnostic alignment slip with date, time, and paper test cut, and execute an automated paper cut (or drawer kick if cash drawer is attached).",
        },
        {
          num: 10,
          title: "Enable Auto-Print on POS Order & KOT Firing",
          body: "Toggle 'Auto-Print Customer Receipt on Payment' and 'Auto-Print KOT on Kitchen Fire'. Orders placed by waiters or table QR guests will now print automatically without cashier intervention.",
        },
      ],
      troubleshooting: [
        {
          q: "Printer fails to print over LAN (Connection Timeout)",
          a: "Verify that the POS terminal device and the printer are connected to the EXACT same local Wi-Fi router / subnet. Ping the printer IP from terminal to confirm connectivity.",
        },
        {
          q: "Printed text appears as garbled symbols or random characters",
          a: "Confirm the printer supports standard ESC/POS command protocol. Most modern 80mm/58mm thermal printers support ESC/POS natively.",
        },
      ],
    },

    swiggy: {
      title: "Swiggy Restaurant POS Integration Guide",
      subtitle: "Official Swiggy Builders Club / Merchant POS Bridge setup, outlet mapping & order relay",
      icon: ShoppingBag,
      color: "text-warning",
      bgColor: "bg-warning/10 border-warning/30",
      totalSteps: 5,
      prerequisites: [
        "Active Swiggy Restaurant Partner listing (partner.swiggy.com)",
        "Valid FSSAI license & GSTIN registered on Swiggy",
        "Point of Contact (POC) or Swiggy Partner Helpdesk access",
      ],
      steps: [
        {
          num: 1,
          title: "Step 1 — Request Official Integration Access",
          body: "Submit your POS integration request to Swiggy. Important notice: Swiggy Builders Club's enterprise application (mcp.swiggy.com/builders/enterprises/) is designed for its commerce MCP platform. It is not confirmed as the merchant-side restaurant POS order-relay API. Contact Swiggy to obtain confirmation and the correct restaurant POS partnership onboarding route.",
          tip: "RestroNex is platform-ready. Contact builders@swiggy.in or your restaurant's Swiggy account manager to initiate POS relay authorization.",
          actionText: "Contact Swiggy Partnership Team",
          actionUrl: "mailto:builders@swiggy.in?subject=RestroNex%20POS%20Integration%20Request",
        },
        {
          num: 2,
          title: "Step 2 — Obtain Merchant POS API Credentials",
          body: "Obtain merchant POS API credentials from authorized Swiggy integration channels. Swiggy technical support or your integration POC will provide: Partner Client ID, Partner Token / API Secret, Webhook Signing Secret, and Merchant ID. RestroNex encrypts all secrets with AES-256-GCM.",
          code: `${origin}/api/webhooks/aggregators/swiggy`,
          codeLabel: "Swiggy Production Webhook URL",
          actionText: "Configure Swiggy Credentials",
          providerKey: "swiggy",
        },
        {
          num: 3,
          title: "Step 3 — Locate Swiggy Store ID for Each Outlet",
          body: "Log in to the Swiggy Partner Portal (partner.swiggy.com). Under 'Outlet Profile' or 'Store Info', locate your numeric or alphanumeric Swiggy Store ID (e.g., 784920) for each physical restaurant branch.",
          tip: "Each physical branch in RestroNex maps to a separate Swiggy Store ID.",
        },
        {
          num: 4,
          title: "Step 4 — Complete Outlet Mapping Table",
          body: "Open RestroNex Online Integrations → Swiggy → Manage Outlets. Map each physical outlet branch to its corresponding Swiggy Store ID. This ensures incoming orders dispatch KOTs to the exact kitchen station.",
          actionText: "Open Online Ordering Console",
          actionUrl: "/app/integrations/online",
        },
        {
          num: 5,
          title: "Step 5 — Verify Connection & Live Activation",
          body: "Run the Connection Verification check. Connection status will display 'Provider approval required' until Swiggy partner onboarding authorizes POS order relay and approves the webhook registration. RestroNex never simulates a connected state prematurely.",
          warning: "Never assume credentials alone mean live orders are active. Swiggy POS relay mode must be enabled by Swiggy technical operations.",
        },
      ],
      troubleshooting: [
        {
          q: "Why does status display 'PROVIDER APPROVAL REQUIRED'?",
          a: "Swiggy requires merchant authorization and POS relay enablement on their backend. Once your Swiggy POC switches your restaurant to POS mode, live orders will flow immediately.",
        },
        {
          q: "Orders fail with HMAC signature verification error",
          a: "RestroNex cryptographically verifies every webhook using HMAC-SHA256. Ensure the Webhook Signing Secret in RestroNex matches the key assigned in your Swiggy partner profile.",
        },
      ],
    },

    zomato: {
      title: "Zomato for Business POS Integration Guide",
      subtitle: "Official Zomato Developer Platform setup, NDA milestones, res_id mapping & live sync",
      icon: ShoppingBag,
      color: "text-destructive",
      bgColor: "bg-destructive/10 border-destructive/30",
      totalSteps: 5,
      prerequisites: [
        "Active Zomato for Business merchant account (zomato.com/business)",
        "Valid FSSAI license & GSTIN linked to your Zomato listing",
        "Assigned Zomato technical onboarding Point of Contact (POC)",
      ],
      steps: [
        {
          num: 1,
          title: "Step 1 — Apply for POS Integration on Developer Platform",
          body: "Open the official Zomato POS Developer Platform (zomato.com/developer/integration/). Complete the standard onboarding milestones: (1) Pre-integration review, (2) NDA execution, (3) POC assignment, (4) Technical integration, and (5) Go-live sign-off. Alternatively, email pos-partnership@zomato.com.",
          tip: "Official Zomato POS integration requires vendor-level authorization with a dedicated integration POC.",
          actionText: "Open Zomato POS Developer Platform",
          actionUrl: "https://www.zomato.com/developer/integration/",
        },
        {
          num: 2,
          title: "Step 2 — Obtain POS ID & Authentication Tokens",
          body: "Once your integration application is approved and NDA executed, Zomato will issue: (1) Zomato POS ID (e.g., POS-RESTRO-001), (2) API Key / Authentication Token, and (3) Webhook Secret / Bearer Token. Enter these into RestroNex settings.",
          code: `${origin}/api/webhooks/aggregators/zomato`,
          codeLabel: "Zomato Production Webhook URL",
          actionText: "Configure Zomato Credentials",
          providerKey: "zomato",
        },
        {
          num: 3,
          title: "Step 3 — Find Zomato Restaurant ID (res_id) Per Branch",
          body: "In Zomato for Business portal, find your numeric Restaurant ID (res_id, e.g., 18942103) for each branch. This ID is also visible in your restaurant's public Zomato listing URL.",
          tip: "Each outlet has a unique res_id. If you operate multiple branches, gather all res_ids before mapping.",
        },
        {
          num: 4,
          title: "Step 4 — Map Zomato Outlets Table",
          body: "Open RestroNex Online Integrations → Zomato → Manage Outlets. Map each RestroNex physical outlet to its assigned Zomato res_id. Configure prep times and pricing markup rules.",
          actionText: "Open Online Ordering Console",
          actionUrl: "/app/integrations/online",
        },
        {
          num: 5,
          title: "Step 5 — Verify Connection & Live Activation",
          body: "Run the Connection Verification check. RestroNex validates credential format, outlet mapping completeness, and webhook readiness. Status honestly reflects provider onboarding status and displays 'Provider approval required' until live orders are confirmed.",
          warning: "Zomato requires automated order acceptance and status callbacks (CONFIRMED, FOOD_READY, DISPATCHED). RestroNex provides full status synchronization out of the box.",
        },
      ],
      troubleshooting: [
        {
          q: "How do I contact Zomato POS Partnership team?",
          a: "You can email pos-partnership@zomato.com directly or raise a POS Integration ticket in the Zomato for Business merchant app.",
        },
        {
          q: "Why is my status 'OUTLET_MAPPING_PENDING'?",
          a: "You have saved your credentials, but you have not yet mapped any physical RestroNex branch to a Zomato res_id. Go to Online Integrations and add at least one outlet mapping.",
        },
      ],
    },

    aggregators: {
      title: "Online Ordering (Swiggy & Zomato) Overview",
      subtitle: "Official merchant partner onboarding, multi-outlet store mapping, and menu synchronization",
      icon: ShoppingBag,
      color: "text-warning",
      bgColor: "bg-warning/10 border-warning/30",
      totalSteps: 5,
      prerequisites: [
        "Active Swiggy Restaurant Partner listing (partner.swiggy.com)",
        "Active Zomato for Business listing (zomato.com/business)",
        "Valid FSSAI license & GSTIN certificate linked to aggregator listings",
      ],
      steps: [
        {
          num: 1,
          title: "Step 1 — Understand Two-Scope Architecture",
          body: "Platform-level vendor credentials (POS Partner Token, API Secret, Signing Secret) are managed at the platform level. Restaurant-level configuration (Store IDs, res_ids, prep times, pricing markups) is managed per outlet in RestroNex.",
          tip: "Select the dedicated Swiggy or Zomato tab above for platform-specific step-by-step guides.",
        },
        {
          num: 2,
          title: "Step 2 — Request Official Aggregator Access",
          body: "Apply for official integration via Swiggy Builders Club / POC and Zomato Developer Platform (zomato.com/developer/integration/). Complete onboarding milestones and NDA execution.",
          actionText: "Contact Swiggy Partnership",
          actionUrl: "mailto:builders@swiggy.in",
        },
        {
          num: 3,
          title: "Step 3 — Configure Webhook Endpoints",
          body: "Provide RestroNex webhook endpoints to the aggregator technical teams. RestroNex verifies incoming orders using HMAC-SHA256 signatures.",
          code: `${origin}/api/webhooks/aggregators/swiggy`,
          codeLabel: "Production Webhook Endpoints",
        },
        {
          num: 4,
          title: "Step 4 — Map RestroNex Outlets to External Listings",
          body: "Map your physical outlets to Swiggy Store IDs and Zomato res_ids in the Online Ordering Console.",
          actionText: "Open Online Ordering Console",
          actionUrl: "/app/integrations/online",
        },
        {
          num: 5,
          title: "Step 5 — Verify Connection & Kitchen Flow",
          body: "Test verification checks credential readiness and outlet mappings. Status honestly displays 'Provider approval required' until live orders arrive and are acknowledged.",
        },
      ],
      troubleshooting: [
        {
          q: "Why does my status show 'PROVIDER APPROVAL REQUIRED'?",
          a: "Direct Swiggy and Zomato API access requires an active commercial contract with the aggregator. RestroNex is fully architected and ready; simply request POS API enablement from your account manager.",
        },
        {
          q: "Aggregator order arrives but kitchen KOT does not print",
          a: "Ensure you mapped the incoming Store ID to an active outlet in RestroNex, and confirm that your KOT thermal printer is assigned to that outlet.",
        },
      ],
    },

    accounting: {
      title: "Accounting & ERP Export Setup (Tally / Zoho Books)",
      subtitle: "One-click TallyPrime XML voucher exports, GST tax breakdowns, and daily day-end registers",
      icon: FileSpreadsheet,
      color: "text-violet",
      bgColor: "bg-violet/10 border-violet/30",
      totalSteps: 6,
      prerequisites: [
        "TallyPrime or Tally.ERP 9 installed on accounting PC, or Zoho Books account",
        "Configured Chart of Accounts in Tally matching your restaurant ledger names",
      ],
      steps: [
        {
          num: 1,
          title: "Select Report Type & Export Frequency",
          body: "Navigate to RestroNex Accounting & Exports tab. Choose whether you want a Daily Sales Day-End Summary, Item-wise Sales Register, GST Tax Breakdown, or Expense Voucher report.",
        },
        {
          num: 2,
          title: "Select Date Range & Outlet Branch",
          body: "Filter by specific business day or date range. For multi-outlet businesses, select an individual branch or download consolidated organization-wide books.",
        },
        {
          num: 3,
          title: "Choose Export Format (Tally XML vs Excel / CSV)",
          body: "Select 'Tally XML' for direct import into TallyPrime / Tally.ERP 9 vouchers. Select 'Excel / CSV' for Zoho Books, QuickBooks, SAP, or manual spreadsheet analysis.",
        },
        {
          num: 4,
          title: "Configure Tally Ledger Names",
          body: "Customize your default ledger names in RestroNex to match your Tally Chart of Accounts: (1) Sales Ledger: 'Restaurant Food Sales', (2) CGST Ledger: 'Output CGST 9%', (3) SGST Ledger: 'Output SGST 9%', (4) Party Ledger: 'Cash / Counter POS'.",
          tip: "Matching ledger names exactly prevents voucher import rejection errors in Tally.",
        },
        {
          num: 5,
          title: "Download Verified XML / CSV File",
          body: "Click 'Export Vouchers'. RestroNex compiles paid orders, discounts, taxes, and tenders into a validated Tally XML envelope file named 'RestroNex_Tally_Sales_YYYY-MM-DD.xml'.",
          actionText: "Export Accounting Data Now",
          providerKey: "accounting",
        },
        {
          num: 6,
          title: "Import into TallyPrime (Import Data → Vouchers)",
          body: "Open your company in TallyPrime. From the top menu, click 'Import' (Alt+O) → 'Transactions' / 'Vouchers'. In File Format select 'XML', choose the downloaded RestroNex file, and press Enter. All daily sales, tax, and cash vouchers will be posted instantly.",
        },
      ],
      troubleshooting: [
        {
          q: "Tally displays 'Ledger does not exist' during import",
          a: "Ensure the ledger names configured in RestroNex settings exist in your Tally company master, or create the ledgers in Tally beforehand.",
        },
        {
          q: "Imported voucher totals differ by a few paise",
          a: "Enable 'Round-off Ledger' in RestroNex accounting settings to automatically absorb 50-paise rounding differentials.",
        },
      ],
    },
  };

  const currentGuideData = guides[activeGuide];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-black/70 backdrop-blur-xs animate-in fade-in">
      <div className="bg-surface rounded-2xl shadow-2xl max-w-4xl w-full max-h-[90vh] flex flex-col border border-border overflow-hidden">
        {/* Modal Header */}
        <div className="p-5 sm:p-6 border-b border-border flex items-center justify-between bg-gradient-to-r from-surface-secondary to-surface">
          <div className="flex items-center gap-3">
            <div className={`w-11 h-11 rounded-xl flex items-center justify-center ${currentGuideData.bgColor} ${currentGuideData.color} shadow-xs`}>
              <currentGuideData.icon className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-muted-foreground">
                  Step-by-Step Self-Service Integration Guide
                </span>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-bold bg-success/15 text-success">
                  Production Ready
                </span>
              </div>
              <h2 className="text-xl font-black text-foreground">{currentGuideData.title}</h2>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-xl text-muted-foreground hover:text-foreground hover:bg-surface-hover transition cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Guide Switcher Tabs */}
        <div className="flex items-center gap-1.5 px-6 pt-3 pb-2 border-b border-border overflow-x-auto bg-surface-secondary">
          {[
            { key: "razorpay", label: "Razorpay (Payments)", icon: CreditCard },
            { key: "whatsapp", label: "Meta WhatsApp", icon: MessageSquare },
            { key: "printer", label: "Thermal Printers", icon: Printer },
            { key: "swiggy", label: "Swiggy POS Bridge", icon: ShoppingBag },
            { key: "zomato", label: "Zomato POS Bridge", icon: ShoppingBag },
            { key: "aggregators", label: "Aggregators Overview", icon: ShoppingBag },
            { key: "accounting", label: "Tally & Accounting", icon: FileSpreadsheet },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeGuide === tab.key;
            return (
              <button
                key={tab.key}
                onClick={() => {
                  setActiveGuide(tab.key as GuideKey);
                  setCurrentStep(1);
                }}
                className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${
                  isActive
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : "text-muted-foreground hover:bg-surface-elevated hover:text-foreground"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          {/* Prerequisites Banner */}
          <div className="p-4 rounded-xl bg-warning/7 border border-warning/30 space-y-2">
            <div className="text-xs font-bold text-warning flex items-center gap-1.5 uppercase tracking-wide">
              <ShieldCheck className="w-4 h-4 text-warning" />
              Prerequisites Before You Begin
            </div>
            <ul className="text-xs text-warning space-y-1 list-disc list-inside">
              {currentGuideData.prerequisites.map((p, idx) => (
                <li key={idx}>{p}</li>
              ))}
            </ul>
          </div>

          {/* Stepper Progress Bar */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-bold text-muted-foreground">
              <span>Step {currentStep} of {currentGuideData.totalSteps}</span>
              <span className="text-success">
                {Math.round((currentStep / currentGuideData.totalSteps) * 100)}% Complete
              </span>
            </div>
            <div className="w-full h-2 rounded-full bg-surface-secondary overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-success to-success transition-all duration-300"
                style={{ width: `${(currentStep / currentGuideData.totalSteps) * 100}%` }}
              />
            </div>
          </div>

          {/* Current Step Card */}
          {(() => {
            const step = currentGuideData.steps[currentStep - 1];
            return (
              <div className="p-5 sm:p-6 rounded-2xl border border-border bg-surface shadow-xs space-y-4">
                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 rounded-xl bg-primary text-primary-foreground font-black text-lg flex items-center justify-center shrink-0 shadow-xs">
                    {step.num}
                  </div>
                  <div className="space-y-1.5 flex-1">
                    <h3 className="text-lg font-bold text-foreground">{step.title}</h3>
                    <p className="text-sm text-muted-foreground leading-relaxed">{step.body}</p>
                  </div>
                </div>

                {/* Optional copyable code / URL */}
                {step.code && (
                  <div className="p-3 rounded-xl bg-surface-secondary border border-border space-y-1.5">
                    <div className="text-[11px] font-bold text-muted-foreground uppercase">{step.codeLabel || "Endpoint URL"}</div>
                    <div className="flex items-center gap-2">
                      <code className="text-xs bg-surface px-3 py-2 rounded-lg border border-border text-foreground font-mono flex-1 overflow-x-auto">
                        {step.code}
                      </code>
                      <button
                        onClick={() => copyToClipboard(step.code!, step.codeLabel || "URL")}
                        className="px-3 py-2 rounded-lg bg-surface-elevated hover:bg-surface-hover border border-border text-xs font-bold text-foreground flex items-center gap-1.5 transition cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        {copiedText === (step.codeLabel || "URL") ? "Copied!" : "Copy"}
                      </button>
                    </div>
                  </div>
                )}

                {/* Optional Tip */}
                {step.tip && (
                  <div className="p-3 rounded-xl bg-success/10 border border-success/30 text-xs text-success flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-success shrink-0" />
                    <span><strong>Pro Tip:</strong> {step.tip}</span>
                  </div>
                )}

                {/* Optional Warning */}
                {step.warning && (
                  <div className="p-3 rounded-xl bg-destructive/10 border border-destructive/30 text-xs text-destructive flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-destructive shrink-0" />
                    <span><strong>Important:</strong> {step.warning}</span>
                  </div>
                )}

                {/* Action buttons if step has action */}
                <div className="flex flex-wrap items-center gap-2 pt-2">
                  {step.actionUrl && (
                    <a
                      href={step.actionUrl}
                      target={step.actionUrl.startsWith("mailto:") ? undefined : "_blank"}
                      rel="noopener noreferrer"
                      className="px-4 py-2 rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold flex items-center gap-2 shadow-xs transition cursor-pointer"
                    >
                      <ExternalLink className="w-4 h-4" />
                      {step.actionText || "Open Official Portal"}
                    </a>
                  )}
                  {step.actionText && !step.actionUrl && onOpenConfigure && (
                    <button
                      onClick={() => {
                        onClose();
                        onOpenConfigure(step.providerKey || activeGuide);
                      }}
                      className="px-4 py-2 rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold flex items-center gap-2 shadow-xs transition cursor-pointer"
                    >
                      <Sparkles className="w-4 h-4" />
                      {step.actionText} →
                    </button>
                  )}
                </div>
              </div>
            );
          })()}

          {/* Stepper Navigation Buttons */}
          <div className="flex items-center justify-between pt-2">
            <button
              onClick={() => setCurrentStep((prev) => Math.max(1, prev - 1))}
              disabled={currentStep === 1}
              className="px-4 py-2 rounded-xl border border-border text-xs font-bold text-foreground hover:bg-surface-hover disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 transition cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" /> Previous Step
            </button>

            <button
              onClick={() => setCurrentStep((prev) => Math.min(currentGuideData.totalSteps, prev + 1))}
              disabled={currentStep === currentGuideData.totalSteps}
              className="px-5 py-2 rounded-xl bg-primary hover:bg-primary-hover text-primary-foreground text-xs font-bold disabled:opacity-40 disabled:cursor-not-allowed flex items-center gap-1.5 shadow-xs transition cursor-pointer"
            >
              Next Step <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {/* Step Quick-jump Pills */}
          <div className="flex items-center justify-center gap-1.5 flex-wrap pt-2">
            {currentGuideData.steps.map((s) => (
              <button
                key={s.num}
                onClick={() => setCurrentStep(s.num)}
                className={`w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center transition cursor-pointer ${
                  currentStep === s.num
                    ? "bg-primary text-primary-foreground shadow-xs"
                    : currentStep > s.num
                    ? "bg-success/15 text-success"
                    : "bg-surface-secondary text-muted-foreground hover:bg-surface-hover"
                }`}
                title={s.title}
              >
                {s.num}
              </button>
            ))}
          </div>

          {/* Troubleshooting Section */}
          <div className="pt-4 border-t border-border space-y-3">
            <div className="text-xs font-bold uppercase tracking-wider text-muted-foreground flex items-center gap-1.5">
              <HelpCircle className="w-4 h-4 text-muted-foreground" />
              Frequently Encountered Troubleshooting Scenarios
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {currentGuideData.troubleshooting.map((item, idx) => (
                <div key={idx} className="p-3.5 rounded-xl bg-surface-secondary border border-border text-xs space-y-1">
                  <div className="font-bold text-foreground">{item.q}</div>
                  <div className="text-muted-foreground leading-relaxed">{item.a}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="p-4 sm:p-5 border-t border-border bg-surface-secondary flex items-center justify-between">
          <div className="text-xs text-muted-foreground">
            Need dedicated engineering assistance? Contact support@restronexpos.com
          </div>
          <button
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-border bg-surface-elevated hover:bg-surface-hover text-xs font-bold text-foreground transition cursor-pointer"
          >
            Close Guide
          </button>
        </div>
      </div>
    </div>
  );
}
