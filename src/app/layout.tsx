import type { Metadata, Viewport } from "next";
import { PreloadResources } from "./preload-resources";
import { Geist } from "next/font/google";
import { getAppUrl } from "@/lib/site-config";
import "./globals.css";

const geist = Geist({
  variable: "--font-geist",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  metadataBase: new URL(getAppUrl()),
  title: "Flake",
  description:
    "Track danske og amerikanske e-commerce shops, live Meta Ad Library annoncer, pixels, Shopify apps, produkter, landing pages, hooks og ad copy.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Flake",
  },
  icons: {
    icon: [
      { url: "/icons/favicon-32.png?v=2", sizes: "32x32", type: "image/png" },
      { url: "/icons/favicon-192.png?v=2", sizes: "192x192", type: "image/png" },
    ],
    shortcut: "/icons/favicon-32.png?v=2",
    apple: [
      { url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  themeColor: [
    { media: "(max-width: 1023px)", color: "#ffffff" },
    { media: "(min-width: 1024px)", color: "#05060B" },
  ],
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const mediaOrigin = getOrigin(process.env.R2_PUBLIC_URL);
  return (
    <html
      lang="da"
      suppressHydrationWarning
      className={geist.variable}
    >
      <body className="h-full overflow-hidden bg-[#F7F8FB] text-[#0F172A] antialiased selection:bg-[#0027eb]/15 selection:text-[#0027eb] lg:bg-[#05060B]">
        <PreloadResources mediaOrigin={mediaOrigin} />
        {children}
      </body>
    </html>
  );
}

function getOrigin(url?: string): string | null {
  try {
    return url ? new URL(url).origin : null;
  } catch {
    return null;
  }
}
