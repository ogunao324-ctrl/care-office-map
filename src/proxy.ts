import { NextResponse, type NextRequest } from "next/server";
import { authConfigFromEnv, SESSION_COOKIE, verifySession } from "@/lib/auth";

/**
 * ログイン必須化（Next.js 16 では middleware.ts ではなく proxy.ts）
 *
 * /login と /api/login 以外の全部（画面・事業所データ public/data/*.json・API）でログインの印を確かめる。
 * - 印が無い・古い：画面なら /login へ、データと API なら 401
 * - APP_PASSWORD が未設定：Vercel の上では誰も入れない（設定の案内を出す）。手元ではそのまま通す
 *
 * API の側でも同じ確かめをする（proxy の当て先から外れても守れるように）。
 */
export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (pathname === "/login" || pathname === "/api/login") return NextResponse.next();

  const cfg = authConfigFromEnv();
  if (!cfg) {
    if (!process.env.VERCEL) return NextResponse.next();
    return new NextResponse(
      "パスワードがまだ設定されていません。Vercel の Settings → Environment Variables に APP_PASSWORD を入れて、デプロイし直してください。",
      { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8" } },
    );
  }

  if (await verifySession(request.cookies.get(SESSION_COOKIE)?.value, cfg)) return NextResponse.next();

  if (pathname.startsWith("/api/") || pathname.startsWith("/data/")) {
    return NextResponse.json({ error: "ログインしてください" }, { status: 401 });
  }
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  if (pathname !== "/") url.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: [
    // Next の部品（JS・CSS・書体）・アイコン（/icon.png・/icons/・/apple-icon.png）・アプリの情報（manifest）は
    // ログイン前の画面やホーム画面に置くときにも要るので外す（どれもデータは入っていない）
    "/((?!_next/static|_next/image|favicon\\.ico|icon|apple-icon|manifest\\.webmanifest$).*)",
  ],
};
