/**
 * API で使う小物（サーバー側だけ）
 */

import type { NextRequest } from "next/server";
import { authConfigFromEnv, SESSION_COOKIE, verifySession } from "@/lib/auth";

/** ログイン済みか（proxy.ts と同じ確かめを API の中でもする） */
export async function isLoggedIn(req: NextRequest): Promise<boolean> {
  const cfg = authConfigFromEnv();
  if (!cfg) return !process.env.VERCEL;
  return verifySession(req.cookies.get(SESSION_COOKIE)?.value, cfg);
}

/**
 * 書き込みは、このサイトの画面から送られたものだけ受け付ける（よそのサイトに仕込まれた送信を断る）。
 * Origin が付いていなければ（古いブラウザなど）通す。Cookie は SameSite=Lax なので、それでも他サイトからは届かない。
 */
export function sameOrigin(req: NextRequest): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === (req.headers.get("x-forwarded-host") ?? req.headers.get("host") ?? req.nextUrl.host);
  } catch {
    return false;
  }
}

/** 総当たり対策で数えるときの「誰か」（接続元の IP） */
export function clientIp(req: NextRequest): string {
  return (req.headers.get("x-forwarded-for")?.split(",")[0] ?? req.headers.get("x-real-ip") ?? "unknown").trim().slice(0, 64);
}

export function isHttps(req: NextRequest): boolean {
  return (req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(":", "")) === "https";
}
