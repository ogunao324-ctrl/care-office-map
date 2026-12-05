"use client";

/**
 * 報告書（PDF）を作る・見る・保存する・共有する。
 *  - ReportButtons … 月ごとの営業活動報告書（月ごとの記録のまとめの下）
 *  - VisitPdfLinks … 1回分の営業訪問報告書（記録の1件ごと）
 * PDF はサーバー（/api/report）が作る。共有は端末の共有シート（メール・LINE・AirDrop など）を使う
 */

import { useState } from "react";
import { reportFileName, visitFileName } from "@/lib/report";
import type { SalesRecord } from "@/lib/sales";
import { ACT, ACT_MAIN } from "./ui";

type Kind = "open" | "dl" | "share";

function usePdf(query: string, fileName: string) {
  const [busy, setBusy] = useState<Kind | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const canShare = typeof navigator !== "undefined" && typeof navigator.canShare === "function";

  const getPdf = async (): Promise<File> => {
    const r = await fetch(`/api/report?${query}`, { cache: "no-store" });
    if (r.status === 401) {
      window.location.assign(new URL("/login", window.location.href));
      throw new Error("ログインし直してください");
    }
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `報告書を作れませんでした（${r.status}）`);
    return new File([await r.blob()], fileName, { type: "application/pdf" });
  };
  const run = (key: Kind, fn: (f: File) => Promise<void> | void) => async () => {
    setBusy(key);
    setErr(null);
    try {
      await fn(await getPdf());
    } catch (e) {
      // 共有シートを閉じただけ（AbortError）は失敗ではない
      if (!(e instanceof DOMException && e.name === "AbortError")) setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };
  return {
    busy,
    err,
    canShare,
    open: run("open", (f) => {
      const url = URL.createObjectURL(f);
      if (!window.open(url, "_blank", "noopener")) window.location.assign(url);
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }),
    download: run("dl", (f) => {
      const a = document.createElement("a");
      a.href = URL.createObjectURL(f);
      a.download = f.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    }),
    share: run("share", async (f) => {
      if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f], title: f.name.replace(/\.pdf$/, "") });
      else throw new Error("この端末では共有できません。「ダウンロード」で保存してから送ってください");
    }),
  };
}

/** 月ごとの営業活動報告書 */
export function ReportButtons({ month, by, onCsv }: { month: string; by: string; onCsv: () => void }) {
  const p = usePdf(`month=${month}${by ? `&by=${encodeURIComponent(by)}` : ""}`, reportFileName(month, by || undefined));
  const label = (k: Kind, s: string) => (p.busy === k ? "作っています…" : s);
  return (
    <div className="grid gap-1.5 border-t border-white/10 pt-2">
      <p className="text-xs font-bold">
        営業活動報告書（PDF）
        <span className="ml-1 font-normal text-muted">{by ? `${by}さんの分` : "全員の分"}</span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={`${ACT} ${ACT_MAIN} py-1.5 text-xs`} onClick={p.open} disabled={!!p.busy}>
          {label("open", "開く")}
        </button>
        <button type="button" className={`${ACT} py-1.5 text-xs`} onClick={p.download} disabled={!!p.busy}>
          {label("dl", "ダウンロード")}
        </button>
        {p.canShare && (
          <button type="button" className={`${ACT} py-1.5 text-xs`} onClick={p.share} disabled={!!p.busy}>
            {label("share", "共有（メール・LINE など）")}
          </button>
        )}
        <button type="button" className="ml-auto text-[11px] text-muted underline underline-offset-2" onClick={onCsv}>
          CSV（Excel）
        </button>
      </div>
      {p.err && <p className="text-xs font-bold text-[#fb7185]">{p.err}</p>}
    </div>
  );
}

/** 1回分の営業訪問報告書（記録の1件ごとに出す小さな操作） */
export function VisitPdfLinks({ r }: { r: Pick<SalesRecord, "id" | "date" | "officeName"> }) {
  const p = usePdf(`id=${encodeURIComponent(r.id)}`, visitFileName(r.date, r.officeName));
  // iPad の指でも押しやすいように、小さめのボタンにする
  const link = "rounded-md border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[12px] font-bold text-[#e2e8f0] hover:bg-white/10";
  return (
    <>
      <span className="inline-flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
        <span className="font-bold">報告書PDF</span>
        {p.busy ? (
          <span className="py-1">作っています…</span>
        ) : (
          <>
            <button type="button" className={link} onClick={p.open}>
              開く
            </button>
            <button type="button" className={link} onClick={p.download}>
              保存
            </button>
            {p.canShare && (
              <button type="button" className={link} onClick={p.share}>
                共有
              </button>
            )}
          </>
        )}
      </span>
      {p.err && <span className="basis-full text-[11px] font-bold text-[#fb7185]">{p.err}</span>}
    </>
  );
}
