import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { getMode, getPalette } from "@/lib/mode";
import { ShellProvider } from "@/components/shell/ShellContext";
import AppShell from "@/components/shell/AppShell";
import { LiveQuotesProvider } from "@/components/live/LiveQuotes";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = { title: { default: "swingT", template: "%s · swingT" }, description: "Personal investing desk" };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const [mode, palette] = await Promise.all([getMode(), getPalette()]);
  return (
    <html lang="en" data-palette={palette === "cb" ? "cb" : undefined}>
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <ShellProvider mode={mode}>
          <LiveQuotesProvider>
            <AppShell>{children}</AppShell>
          </LiveQuotesProvider>
        </ShellProvider>
      </body>
    </html>
  );
}
