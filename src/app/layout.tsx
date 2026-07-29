import type { Metadata } from "next";
import { JetBrains_Mono, Space_Grotesk } from "next/font/google";
import "./globals.css";

const display = Space_Grotesk({
  variable: "--font-body",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const mono = JetBrains_Mono({
  variable: "--font-hud",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

export const metadata: Metadata = {
  title: "Bdigi Uygulama Denetçisi",
  description:
    "Uluslararası standartlara dayalı uygulama denetimi, keşif ve ekran videosu",
  icons: {
    icon: [{ url: "/bdigi-logo.png", type: "image/png" }],
    apple: [{ url: "/bdigi-logo.png", type: "image/png" }],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="tr"
      className={`${display.variable} ${mono.variable} h-full antialiased`}
    >
      <body className="min-h-full font-body text-[15px] leading-relaxed text-[var(--fg)]">
        {children}
      </body>
    </html>
  );
}
