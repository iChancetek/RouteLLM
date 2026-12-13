import type { Metadata } from "next";
import { Inter, JetBrains_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { AuthTenantProvider } from "@/context/AuthTenantContext";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

const spaceGrotesk = Space_Grotesk({
  subsets: ["latin"],
  variable: "--font-space-grotesk",
  display: "swap",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-jetbrains-mono",
  display: "swap",
});

export const metadata: Metadata = {
  title: "RouteLLM — The Neural Fabric for Frontier AI",
  description:
    "One unified AI gateway. Every frontier and open-weight model. Intelligent multi-provider routing, evaluation, and multi-tenant orchestration by ChanceTEK LLC.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`dark ${inter.variable} ${spaceGrotesk.variable} ${jetbrainsMono.variable}`}
    >
      <body className="font-sans antialiased bg-[#03050A] text-slate-100 selection:bg-cyan-400/25 selection:text-cyan-200">
        <AuthTenantProvider>{children}</AuthTenantProvider>
      </body>
    </html>
  );
}
