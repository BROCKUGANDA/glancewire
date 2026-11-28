import type { Metadata } from "next";
import "./globals.css";
import { Toaster } from "@/components/ui/sonner";

export const metadata: Metadata = {
  title: "GLANCEWIRE — Your digital world. Only what matters.",
  description:
    "AI-powered wearable communication intelligence for Even Realities G2. Prioritized, contextual, actionable signals — GLANCE · THINK · ACT. Built by AI Azimara for the Even Realities Heads Up Hackathon 2026.",
  keywords: ["GLANCEWIRE", "AI Azimara", "Even Realities G2", "Telegram", "wearable", "communication intelligence"],
  authors: [{ name: "AI Azimara" }],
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
