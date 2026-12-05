import type { MetadataRoute } from "next";

/**
 * アプリの情報（PWA マニフェスト）。PC の Chrome・Edge の「アプリとしてインストール」や
 * Android の「ホーム画面に追加」で、ここのアイコン・名前がデスクトップ・ホーム画面のアイコンになる。
 * iPhone・iPad のホーム画面のアイコンは src/app/apple-icon.png。
 *
 * アイコンは、つむぐの結び目（組紐）を地図のピンに入れ、下に範囲の円（点線）を敷いたもの（2026-12-05）。
 * 素の画像は public/icons/app-{192,512}.png（角丸）と app-maskable-512.png（Android の形に切り抜かれる用・余白多め）。
 *
 * このファイルとアイコンはログインの前でも読めるようにしている（src/proxy.ts。ホーム画面に置くときに、ログインの印なしで読まれるため）。
 * 中身にデータは無い。
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "つむぐ営業マップ",
    short_name: "営業マップ",
    description: "ケアマネ・相談員への営業の記録を全員で共有し、周辺の事業所を地図で探す",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    orientation: "any",
    background_color: "#060b10",
    theme_color: "#060b10",
    lang: "ja",
    icons: [
      { src: "/icons/app-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/app-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/app-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
