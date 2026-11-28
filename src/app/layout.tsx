import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";

const description =
  "AI-powered wearable communication intelligence for Even Realities G2. Prioritized, contextual, actionable signals — GLANCE · THINK · ACT. Built by AI Azimara for the Even Realities Heads Up Hackathon 2026.";

export const metadata: Metadata = {
  metadataBase: new URL("https://glancewire.aiazimara.com"),
  title: {
    default: "GLANCEWIRE — Your digital world. Only what matters.",
    template: "%s · GLANCEWIRE",
  },
  description,
  applicationName: "GlanceWire",
  keywords: ["GLANCEWIRE", "AI Azimara", "Even Realities G2", "Telegram", "wearable", "communication intelligence"],
  authors: [{ name: "AI Azimara", url: "https://aiazimara.com" }],
  creator: "AI Azimara",
  publisher: "AI Azimara",
  category: "productivity",
  alternates: { canonical: "/" },
  manifest: "/site.webmanifest",
  icons: {
    icon: [
      { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      { url: "/icon-512.png", type: "image/png", sizes: "512x512" },
      { url: "/logo-mark.svg", type: "image/svg+xml" },
    ],
    apple: [{ url: "/apple-icon.png", type: "image/png", sizes: "180x180" }],
  },
  openGraph: {
    type: "website",
    url: "/",
    siteName: "GlanceWire",
    title: "GLANCEWIRE — Your digital world. Only what matters.",
    description,
    locale: "en_US",
    images: [
      {
        url: "/og-image.png",
        width: 1200,
        height: 630,
        alt: "GlanceWire — Signal Atlas for Even Realities G2",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "GLANCEWIRE — Your digital world. Only what matters.",
    description,
    images: ["/og-image.png"],
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "GlanceWire",
  },
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  colorScheme: "dark",
  themeColor: "#07110E",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="antialiased bg-background text-foreground">
        {children}
        <Toaster position="bottom-right" richColors />
      </body>
    </html>
  );
}
