"use client";

/**
 * アプリを共有する画面（QRコード）。営業担当の人のスマホ・iPad で読み取ってもらう。
 *
 *  - QRコードには、このアプリの URL だけを入れる（パスワードは入れない。口頭など別の方法で伝えてもらう）
 *  - URL のコピー・端末の共有（LINE・メールなど）・QRコードの画像の保存
 *  - ホーム画面・デスクトップに置く方法（PC の Chrome・Edge・Android では「インストール」のボタンも出す）
 *
 * QRコードは端末の中で作る（qrcode。外のサービスには送らない）。
 */

import { useEffect, useState, useSyncExternalStore } from "react";
import { ACT, ACT_MAIN } from "./ui";

// ---------- 「アプリとしてインストール」（Chrome・Edge・Android） ----------
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
let installEvent: InstallEvent | null = null;
const listeners = new Set<() => void>();
if (typeof window !== "undefined") {
  // 開いてすぐに来るので、画面を開く前から受け取っておく
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    installEvent = e as InstallEvent;
    listeners.forEach((f) => f());
  });
  window.addEventListener("appinstalled", () => {
    installEvent = null;
    listeners.forEach((f) => f());
  });
}
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};

export function ShareApp({ onClose }: { onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [qr, setQr] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const install = useSyncExternalStore(
    subscribe,
    () => installEvent,
    () => null,
  );
  const canShare = typeof navigator !== "undefined" && typeof navigator.share === "function";

  useEffect(() => {
    const u = `${window.location.origin}/`;
    let alive = true;
    // QRコードの部品は開いたときにだけ読む（最初の画面を軽くするため）
    import("qrcode")
      .then(({ default: QRCode }) =>
        QRCode.toDataURL(u, { errorCorrectionLevel: "M", margin: 2, width: 560, color: { dark: "#0b141b", light: "#ffffff" } }),
      )
      .then((d) => {
        if (!alive) return;
        setUrl(u);
        setQr(d);
      })
      .catch(() => alive && setMsg("QRコードを作れませんでした"));
    return () => {
      alive = false;
    };
  }, []);

  // Esc で閉じる・開いている間は後ろを動かさない
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setMsg("URL をコピーしました");
    } catch {
      setMsg("コピーできませんでした。URL を長押しして選んでください");
    }
  };
  const share = async () => {
    try {
      await navigator.share({ title: "つむぐ営業マップ", text: "つむぐ営業マップ（パスワードは別に伝えます）", url });
    } catch {
      // 共有シートを閉じただけ
    }
  };
  const saveQr = () => {
    const a = document.createElement("a");
    a.href = qr;
    a.download = "つむぐ営業マップ_QRコード.png";
    document.body.appendChild(a);
    a.click();
    a.remove();
  };
  const doInstall = async () => {
    if (!install) return;
    await install.prompt();
    const r = await install.userChoice;
    if (r.outcome === "accepted") setMsg("インストールしました");
    installEvent = null;
    listeners.forEach((f) => f());
  };

  return (
    <div className="fixed inset-0 z-[3000] overflow-y-auto overscroll-contain bg-black/70 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="アプリを共有">
      {/* 背の高い画面でも上が切れないように、中身が画面より高いときは上から並べる */}
      <div
        className="flex min-h-full items-center justify-center p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.target === e.currentTarget && onClose()}
      >
      <div className="glass grid w-full max-w-sm gap-3 rounded-[1.5rem] bg-[#0b141b]/95! p-5">
        <div className="flex items-center justify-between gap-2">
          <p className="text-[17px] font-bold">アプリを共有</p>
          <button type="button" onClick={onClose} aria-label="閉じる" className="grid h-9 w-9 place-items-center rounded-full bg-white/10 text-lg text-muted hover:bg-white/15">
            ×
          </button>
        </div>
        <p className="text-[13px] leading-relaxed text-muted">スマホ・iPad のカメラで読み取ると、つむぐ営業マップが開きます。</p>

        <div className="mx-auto grid w-full max-w-[260px] place-items-center rounded-2xl bg-white p-2">
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element -- 端末の中で作った画像（data:）なので next/image は使わない
            <img src={qr} alt={`つむぐ営業マップの QRコード（${url}）`} className="aspect-square w-full" />
          ) : (
            <div className="shimmer aspect-square w-full rounded-xl" />
          )}
        </div>
        <p className="select-all break-all text-center text-[13px] tabular-nums text-ink/90">{url}</p>

        <div className="grid grid-cols-2 gap-1.5">
          <button type="button" className={`${ACT} justify-center py-2.5`} onClick={copy} disabled={!url}>
            URL をコピー
          </button>
          <button type="button" className={`${ACT} justify-center py-2.5`} onClick={saveQr} disabled={!qr}>
            QR を画像で保存
          </button>
          {canShare && (
            <button type="button" className={`${ACT} ${ACT_MAIN} col-span-2 justify-center py-2.5`} onClick={share} disabled={!url}>
              共有（LINE・メールなど）
            </button>
          )}
        </div>
        {msg && (
          <p role="status" className="text-center text-xs font-bold text-accent">
            {msg}
          </p>
        )}

        <p className="rounded-xl border border-[#facc15]/30 bg-[#facc15]/[0.07] px-3 py-2 text-xs leading-relaxed">
          <b className="text-[#facc15]">パスワードは QR に入っていません。</b>
          口頭など、別の方法で伝えてください。
        </p>

        <details className="rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs leading-relaxed">
          <summary className="cursor-pointer font-bold">ホーム画面・デスクトップにアイコンを置く</summary>
          {install && (
            <button type="button" className={`${ACT} ${ACT_MAIN} mt-2 w-full justify-center py-2`} onClick={doInstall}>
              この端末にインストール
            </button>
          )}
          <ul className="mt-2 grid list-disc gap-1 pl-4 text-muted">
            <li>
              <b className="text-ink">iPhone・iPad</b>：Safari で開き、下（iPad は上）の共有ボタン → 「ホーム画面に追加」
            </li>
            <li>
              <b className="text-ink">PC（Chrome・Edge）</b>：アドレスバーの右の「インストール」のマーク、またはメニュー → 「キャスト、保存、共有」→「ページをアプリとしてインストール」（Edge は「アプリ」→「このサイトをアプリとしてインストール」）
            </li>
            <li>
              <b className="text-ink">Android</b>：Chrome のメニュー → 「ホーム画面に追加」または「アプリをインストール」
            </li>
          </ul>
        </details>
      </div>
      </div>
    </div>
  );
}
