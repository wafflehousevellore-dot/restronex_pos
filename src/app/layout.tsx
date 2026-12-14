import type { Metadata, Viewport } from "next";
import "./globals.css";
import { brand } from "@/lib/brand";
import E2BTokenSync from "@/components/E2BTokenSync";
import { ClerkProvider } from "@clerk/nextjs";
import { ui } from "@clerk/ui";
import JsonLd from "@/components/marketing/JsonLd";
import { ClerkSessionGuard } from "@/components/auth/ClerkSessionGuard";
import { PwaProvider } from "@/components/pwa/PwaProvider";

export const viewport: Viewport = {
  themeColor: "#090A0F",
  width: "device-width",
  initialScale: 1,
  maximumScale: 5,
  viewportFit: "cover",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://www.restronexpos.com"),
  title: {
    default: `${brand.name} — ${brand.tagline}`,
    template: `%s | ${brand.name}`,
  },
  description: brand.description,
  keywords: [
    "restaurant POS software India",
    "cloud restaurant billing",
    "KOT KDS system",
    "restaurant inventory software",
    "table QR ordering",
    "WhatsApp digital invoices",
    "multi-outlet restaurant POS",
    "thermal printer billing",
  ],
  authors: [{ name: "RestroNex Technologies", url: "https://www.restronexpos.com" }],
  creator: "RestroNex",
  publisher: "RestroNex",
  applicationName: "RestroNex POS",
  alternates: {
    canonical: "https://www.restronexpos.com",
  },
  openGraph: {
    type: "website",
    locale: "en_IN",
    url: "https://www.restronexpos.com",
    title: `${brand.name} — ${brand.tagline}`,
    description: brand.description,
    siteName: "RestroNex Restaurant OS",
    images: [
      {
        url: "/images/pos-billing-terminal.jpg",
        width: 1200,
        height: 630,
        alt: "RestroNex POS Touch Billing Terminal and Receipt Printer",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: `${brand.name} — ${brand.tagline}`,
    description: brand.description,
    images: ["/images/pos-billing-terminal.jpg"],
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  verification: {
    google: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION || undefined,
  },
  icons: {
    icon: [
      { url: "/favicon.ico", sizes: "any" },
      { url: "/icon.png", type: "image/png", sizes: "32x32" },
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/icon-512.png", type: "image/png", sizes: "512x512" },
    ],
    apple: [
      { url: "/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
    shortcut: "/favicon.ico",
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="h-full dark" style={{ colorScheme: "dark" }}>
      <head>
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="icon" href="/icon.png" type="image/png" sizes="32x32" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />
        <JsonLd />
      </head>
      <body className="min-h-full flex flex-col antialiased bg-[#090A0F] text-[#F3F4F6]">
        <ClerkProvider
          ui={ui}
          afterSignOutUrl="/login?action=signout"
          taskUrls={{
            "choose-organization": "/staff/auth-callback",
          }}
          appearance={{
            variables: {
              colorPrimary: "#F97316",
              colorBackground: "#12141C",
              colorText: "#F3F4F6",
              colorTextSecondary: "#9CA3AF",
              colorInputBackground: "#0E1017",
              colorInputText: "#F3F4F6",
              borderRadius: "0.75rem",
            } as any,
            elements: {
              card: "bg-[#12141C] border border-[#1F2430] shadow-lg rounded-2xl",
              headerTitle: "text-[#F3F4F6] font-bold",
              headerSubtitle: "text-[#9CA3AF]",
              formButtonPrimary: "bg-[#F97316] hover:bg-[#EA580C] text-white rounded-xl font-semibold shadow-xs",
              socialButtonsBlockButton: "border border-[#1F2430] bg-[#161923] text-[#F3F4F6] hover:bg-[#1F2430] rounded-xl font-medium",
              formFieldInput: "bg-[#0E1017] border border-[#1F2430] text-[#F3F4F6] rounded-xl focus:border-[#F97316]",
              footerActionLink: "text-[#F97316] hover:underline font-medium",
            },
          }}
        >
          <E2BTokenSync />
          <ClerkSessionGuard />
          <PwaProvider>{children}</PwaProvider>
        </ClerkProvider>
      </body>
    </html>
  );
}
