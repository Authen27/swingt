import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import AgentChat from "@/components/chat/AgentChat";
import { ChatContextProvider } from "@/components/chat/ChatContext";
import Nav from "@/components/Nav";

const geistSans = Geist({ variable: "--font-geist-sans", subsets: ["latin"] });
const geistMono = Geist_Mono({ variable: "--font-geist-mono", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "swingT",
  description: "Personal investing desk",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className={`${geistSans.variable} ${geistMono.variable} antialiased`}>
        <ChatContextProvider>
          <Nav />
          <div className="pb-20 md:pb-0 md:pl-52">
            <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
          </div>
          {/* Assistant is off until ASSISTANT_ENABLED=1 (provider to be decided). */}
          {process.env.ASSISTANT_ENABLED === "1" && <AgentChat />}
        </ChatContextProvider>
      </body>
    </html>
  );
}
