import type { Metadata, Viewport } from "next";
import { Space_Grotesk, Manrope, Noto_Sans_Arabic } from "next/font/google";
import "./globals.css";
import { Providers } from "@/components/providers";
import { ServiceWorkerRegister } from "@/components/service-worker-register";
import { InstallPrompt } from "@/components/install-prompt";
import { ResponsiveTables } from "@/components/responsive-tables";
import { LanguageSync } from "@/components/language-sync";
import { directionOf } from "@/lib/i18n/config";
import { getLocale, getMessages } from "@/lib/i18n/server";
import { I18nProvider } from "@/lib/i18n/provider";

const spaceGrotesk = Space_Grotesk({
  variable: "--font-display",
  subsets: ["latin"],
});

const manrope = Manrope({
  variable: "--font-body",
  subsets: ["latin"],
});

const notoSansArabic = Noto_Sans_Arabic({
  variable: "--font-arabic",
  subsets: ["arabic"],
});

export const metadata: Metadata = {
  title: "Odoo++ Sales Hub 0.2.0",
  description: "A branded Odoo operations workspace for sales visibility, targets, orders, and customer activity.",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Odoo++",
  },
};

export const viewport: Viewport = {
  themeColor: "#e51a27",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const locale = await getLocale();
  const messages = await getMessages(locale);

  return (
    <html
      lang={locale}
      dir={directionOf(locale)}
      suppressHydrationWarning
      className={`${spaceGrotesk.variable} ${manrope.variable} ${notoSansArabic.variable} h-full antialiased`}
    >
      <body suppressHydrationWarning className="min-h-full flex flex-col">
        <ServiceWorkerRegister />
        <ResponsiveTables />
        <I18nProvider locale={locale} messages={messages}>
          <InstallPrompt />
          <Providers>
            <LanguageSync />
            {children}
          </Providers>
        </I18nProvider>
      </body>
    </html>
  );
}
