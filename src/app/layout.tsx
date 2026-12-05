import type { Metadata, Viewport } from "next";
import "@fontsource-variable/space-grotesk";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";

export const metadata: Metadata = {
  title: "つむぐ営業マップ",
  description: "ケアマネ（居宅介護支援）・相談員（相談支援）への営業の記録を全員で共有し、自社（千葉市花見川区浪花町）の周辺の事業所を地図と距離順の一覧で探す",
  appleWebApp: {
    capable: true,
    // 画面が暗い地なので "black"（"default" と同じく不透明で、iOS 26 以降のガラス表示がヘッダーに滲まない）
    statusBarStyle: "black",
    title: "営業マップ",
  },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#060b10",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ja" className="h-full antialiased">
      <body className="h-full">{children}</body>
    </html>
  );
}
