import type { Metadata } from "next";
import "./globals.css";
import { AuthTenantProvider } from "@/context/AuthTenantContext";

export const metadata: Metadata = {
  title: "RouteLLM — Enterprise AI Model Routing & Intelligence Platform",
  description:
    "One gateway. Every model. Intelligent multi-provider AI routing and multi-tenant orchestration by ChanceTEK LLC.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body>
        <AuthTenantProvider>{children}</AuthTenantProvider>
      </body>
    </html>
  );
}

