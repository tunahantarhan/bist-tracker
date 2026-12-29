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
  variable: "--font-inter",
});
// Tabular figures for prices, scores and codes (`font-data` utility). Modified under the OFL:
// the dot inside the zero is removed (no plain-zero alternate exists; `zero` is slashed)
const jetbrainsMono = localFont({
  src: "./fonts/JetBrainsMonoVariable.woff2",
  weight: "100 800",
  display: "swap",
  variable: "--font-jetbrains-mono",
});
// Wordmark fallback where Gill Sans is not installed (Cabin follows Johnston / Gill's humanist
// shapes); not preloaded, so Apple devices never download it
const cabin = localFont({
  src: "./fonts/CabinVariable.woff2",
  weight: "400 700",
  display: "swap",
  variable: "--font-cabin",
  preload: false,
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
    <html lang="tr" className={`${inter.variable} ${jetbrainsMono.variable} ${cabin.variable}`} data-scroll-behavior="smooth">
      <body className={`${inter.className} antialiased bg-slate-950 text-slate-50 min-h-screen`}>
        <SessionGuard />
        {children}
      </body>
    </html>
  );
}
