import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Apontamento de OS",
  description: "Apontamento de ordens de serviço",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="pt-BR">
      <body>{children}</body>
    </html>
  );
}
