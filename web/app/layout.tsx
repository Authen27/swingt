import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { getMode } from "@/lib/mode";
import { ShellProvider } from "@/components/shell/ShellContext";
import AppShell from "@/components/shell/AppShell";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = { title: "swingT", description: "Personal investing desk" };

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const mode = await getMode();
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <ShellProvider mode={mode}>
          <AppShell>{children}</AppShell>
        </ShellProvider>
      </body>
    </html>
  );
}
