import type { Metadata, Viewport } from "next";
import { Familjen_Grotesk, Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geist = Geist({
  subsets: ["latin"],
  variable: "--font-sans",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
});

const display = Familjen_Grotesk({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-display",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Node Runner — Write the workflow in a sentence.",
  description:
    "Describe a backend workflow in plain English, including a Telegram or Slack bot, and deploy it as a Neon Function on your branch. Node Runner stores nothing. Use a project-scoped API key.",
};

export const viewport: Viewport = {
  themeColor: "#D5DDE3",
  colorScheme: "light",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${geist.variable} ${geistMono.variable} ${display.variable} dark`}>
      <body className="bg-[#09090b] text-zinc-50 antialiased overflow-x-hidden selection:bg-[#00e599]/25 selection:text-white">
        {children}
      </body>
    </html>
  );
}
