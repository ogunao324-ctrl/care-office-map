import type { Metadata } from "next";
import { safeNext } from "@/lib/auth";

/**
 * ログイン画面（営業担当で共有する1つのパスワード。src/lib/auth.ts）
 * JavaScript を使わない普通のフォームで /api/login へ送る。
 */

export const metadata: Metadata = { title: "ログイン｜花見川 事業所マップ" };

const ERRORS: Record<string, string> = {
  wrong: "パスワードが違います。",
  locked: "間違いが続いたため、15分ほど受け付けを止めています。時間をおいてやり直してください。",
  unset: "パスワードがまだ設定されていません。管理する人に、Vercel の環境変数 APP_PASSWORD の設定を頼んでください。",
  origin: "送信元が正しくありません。この画面を開き直してから入れてください。",
};

export default async function LoginPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const e = typeof sp.e === "string" ? ERRORS[sp.e] : undefined;
  const next = safeNext(typeof sp.next === "string" ? sp.next : "/");
  return (
    <main className="relative grid h-full place-items-center overflow-y-auto px-4 py-10">
      <div className="aurora" aria-hidden="true" />
      <form method="post" action="/api/login" className="glass relative grid w-full max-w-sm gap-4 rounded-[1.75rem] p-6">
        <div className="flex items-center gap-2.5">
          <span className="brand-mark grid h-10 w-10 shrink-0 place-items-center rounded-[0.9rem]" aria-hidden="true">
            <svg viewBox="0 0 24 24" className="h-[22px] w-[22px]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11Z" />
              <circle cx="12" cy="10" r="2.4" fill="currentColor" stroke="none" />
            </svg>
          </span>
          <h1 className="text-[17px] font-bold leading-tight tracking-wide">
            花見川 <span className="text-grad">事業所マップ</span>
          </h1>
        </div>
        <p className="text-[13px] leading-relaxed text-muted">営業担当の共通のパスワードを入れてください。一度入れると、この端末では30日間そのまま使えます。</p>
        {e && (
          <p role="alert" className="rounded-xl border border-[#f43f5e]/40 bg-[#f43f5e]/10 px-3 py-2 text-[13px] font-bold">
            {e}
          </p>
        )}
        <label className="grid gap-1.5 text-[13px] font-bold">
          パスワード
          <span className="field flex items-center px-3">
            <input
              type="password"
              name="password"
              required
              autoFocus
              autoComplete="current-password"
              enterKeyHint="go"
              className="min-w-0 flex-1 bg-transparent py-2.5 text-base outline-none"
            />
          </span>
        </label>
        <input type="hidden" name="next" value={next} />
        <button type="submit" className="bg-grad rounded-xl py-2.5 text-[15px] font-bold shadow-[0_0_18px_-6px_rgba(46,242,208,0.8)]">
          ログイン
        </button>
      </form>
    </main>
  );
}
