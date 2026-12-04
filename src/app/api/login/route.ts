import { NextResponse, type NextRequest } from "next/server";
import { authConfigFromEnv, checkPassword, createSession, safeNext, SESSION_COOKIE, SESSION_DAYS } from "@/lib/auth";
import { addFail, clearFails, failCount, MAX_FAILS } from "@/lib/server/store";
import { clientIp, isHttps, sameOrigin } from "@/lib/server/request";

/**
 * ログイン（/login の入力欄から送られる。JavaScript なしでも動く普通のフォーム）
 * 合っていれば印（Cookie）を渡して元の画面へ、違えば /login に戻して知らせる。
 */
export async function POST(req: NextRequest) {
  const form = await req.formData().catch(() => null);
  const next = safeNext(form?.get("next"));
  const back = (e: string) => {
    const url = new URL("/login", req.url);
    url.searchParams.set("e", e);
    if (next !== "/") url.searchParams.set("next", next);
    return NextResponse.redirect(url, 303);
  };

  if (!sameOrigin(req)) return back("origin");
  const cfg = authConfigFromEnv();
  if (!cfg) return back("unset");

  const who = clientIp(req);
  if ((await failCount(who)) >= MAX_FAILS) return back("locked");

  const password = form?.get("password");
  if (typeof password !== "string" || !(await checkPassword(password, cfg))) {
    await addFail(who);
    // 続けざまに試されにくいよう、間違えたときは少し待たせる
    await new Promise((r) => setTimeout(r, 600));
    return back("wrong");
  }

  await clearFails(who);
  const res = NextResponse.redirect(new URL(next, req.url), 303);
  res.cookies.set(SESSION_COOKIE, await createSession(cfg), {
    httpOnly: true,
    secure: isHttps(req),
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_DAYS * 86400,
  });
  return res;
}
