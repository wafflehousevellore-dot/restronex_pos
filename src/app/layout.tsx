import { FIRST_LOAD_RECOVERY_SCRIPT } from "@/lib/page-load-error";
import type { Metadata, Viewport } from "next";
import "./globals.css";
import { brand } from "@/lib/brand";
import E2BTokenSync from "@/components/E2BTokenSync";
import { ClerkProvider } from "@clerk/nextjs";
import { ui } from "@clerk/ui";
import JsonLd from "@/components/marketing/JsonLd";
import { ClerkSessionGuard } from "@/components/auth/ClerkSessionGuard";
import { PwaProvider } from "@/components/pwa/PwaProvider";
import { ThemeProvider } from "@/components/theme/ThemeProvider";
import { APP_THEME_COLOR, THEME_INIT_SCRIPT } from "@/lib/app-theme";
import { INSTALL_CAPTURE_SCRIPT } from "@/lib/pwa-install";

export const viewport: Viewport = {
  themeColor: APP_THEME_COLOR,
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
  authors: [{ name: "RestroNex", url: "https://www.restronexpos.com" }],
  creator: "RestroNex",
  publisher: "RestroNex",
  applicationName: "RestroNex POS",
  appleWebApp: { capable: true, title: "RestroNex", statusBarStyle: "black" },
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
    <html lang="en" className="dark h-full" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT + INSTALL_CAPTURE_SCRIPT + FIRST_LOAD_RECOVERY_SCRIPT }} />
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <link rel="icon" href="/icon.png" type="image/png" sizes="32x32" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" sizes="180x180" />
        <JsonLd />
      </head>
      <body className="min-h-full flex flex-col antialiased bg-background text-foreground">
        <ThemeProvider>
        <ClerkProvider
          ui={ui}
          afterSignOutUrl="/login?action=signout"
          taskUrls={{
            "choose-organization": "/staff/auth-callback",
          }}
          appearance={{
            variables: {
              colorPrimary: "var(--primary)",
              colorTextOnPrimaryBackground: "var(--primary-foreground)",
              colorDanger: "var(--destructive-text)",
              colorSuccess: "var(--success-text)",
              colorWarning: "var(--warning-text)",
              colorNeutral: "var(--foreground)",
              colorBackground: "var(--surface)",
              colorText: "var(--foreground)",
              colorTextSecondary: "var(--muted-foreground)",
              colorInputBackground: "var(--surface-secondary)",
              colorInputText: "var(--foreground)",
              borderRadius: "0.75rem",
            } as any,
            elements: {
              card: "bg-surface border border-border shadow-3d-lg rounded-2xl",
              headerTitle: "text-foreground font-bold",
              headerSubtitle: "text-muted-foreground",
              formButtonPrimary: "bg-primary hover:bg-primary-hover text-primary-foreground rounded-xl font-semibold shadow-3d-sm",
              socialButtonsBlockButton: "border border-border bg-surface-secondary text-foreground hover:bg-surface-elevated rounded-xl font-medium",
              formFieldInput: "bg-surface-secondary border border-border text-foreground rounded-xl focus:border-primary",
              footerActionLink: "text-primary hover:underline font-medium",
            },
          }}
        >
          <E2BTokenSync />
          <ClerkSessionGuard />
          <PwaProvider>{children}</PwaProvider>
        </ClerkProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
