import type { Metadata, Viewport } from "next";
import { Archivo } from "next/font/google";
import { ServiceWorkerRegistrar } from "@/components/pwa";
import "./globals.css";

// Self-hosted at build time, so text renders correctly offline too.
// The width axis gives us semi-expanded headings and condensed figures
// from a single family.
const archivo = Archivo({
  subsets: ["latin"],
  axes: ["wdth"],
  variable: "--font-archivo",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Brothers Pharmacy — Inventory & Sales",
  description: "Track medicine stock, expiry dates and daily sales. Works offline.",
  applicationName: "Brothers Rx",
  appleWebApp: {
    capable: true,
    title: "Brothers Rx",
    statusBarStyle: "black-translucent",
  },
  formatDetection: { telephone: false },
  icons: {
    icon: [
      { url: "/icons/icon.svg", type: "image/svg+xml" },
      { url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
    ],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180" }],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#0E2B2F" },
    { media: "(prefers-color-scheme: dark)", color: "#0B1A1C" },
  ],
};

// Applies the saved theme before first paint so dark mode doesn't flash.
const themeScript = `try{var t=localStorage.getItem("brx-theme");if(t==="dark"||(!t&&matchMedia("(prefers-color-scheme: dark)").matches))document.documentElement.dataset.theme="dark"}catch(e){}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={archivo.variable} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="antialiased">
        {children}
        <ServiceWorkerRegistrar />
      </body>
    </html>
  );
}
