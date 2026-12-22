import type { Metadata } from "next";
import localFont from "next/font/local";
import "./globals.css";
import SessionGuard from '@/components/auth/SessionGuard';
import { BRAND } from '@/lib/brand';

// Self-hosted variable fonts (no Google Fonts download at build or dev start),
// subset to Latin + Latin Extended (Turkish letters, ₺, arrows). See fonts/*-OFL.txt.
const inter = localFont({
  src: "./fonts/InterVariable.woff2",
  weight: "100 900",
  display: "swap",
});
// Tabular figures for prices, scores and codes (`font-data` utility)
const jetbrainsMono = localFont({
  src: "./fonts/JetBrainsMonoVariable.woff2",
  weight: "100 800",
  display: "swap",
  variable: "--font-jetbrains-mono",
});

export const metadata: Metadata = {
  title: { default: `${BRAND.name} · ${BRAND.tagline}`, template: `%s · ${BRAND.name}` },
  description: "Matematiksel koşullara dayalı BIST hisse takip platformu",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="tr" className={jetbrainsMono.variable} data-scroll-behavior="smooth">
      <body className={`${inter.className} antialiased bg-slate-950 text-slate-50 min-h-screen`}>
        <SessionGuard />
        {children}
      </body>
    </html>
  );
}
