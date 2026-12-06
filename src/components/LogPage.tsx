"use client";

/**
 * 月ごとの記録の画面（全画面）。営業マップの「N月の記録」「月ごとの記録」から開く。
 * 左の狭い欄の中では探しにくく見にくいので、専用の画面にする（2026-12-05、ユーザーの指示）。
 *
 *  - 月を選ぶ（‹ › と、記録のある月の一覧）。記録した人・結果（会えた／不在）で絞る
 *  - 言葉で探す（事業所名・担当者・渡した物・内容・記録した人）。探すときは全部の月から
 *  - その月のまとめと、営業活動報告書（PDF）・CSV
 *  - 記録の1件ごとに「直す」「消す」と営業訪問報告書（PDF）
 *
 * 記録の画面と同じく履歴を1つ積んで開くので、端末の「戻る」でも閉じられる。
 * 幅のある画面（iPad の横向き・PC）では、左にまとめ、右に記録の2列にする。
 */

import { useEffect, useMemo, useState } from "react";
import { searchKey } from "@/lib/search-text";
import {
  daysBetween,
  fmtDay,
  fmtMonth,
  monthSummary,
  newestFirst,
  officeNos,
  relDay,
  shiftMonth,
  splitList,
  STATUS_INFO,
  type SalesRecord,
} from "@/lib/sales";
import type { Row } from "./OfficeList";
import { ReportButtons, VisitPdfLinks } from "./ReportButtons";
import { peopleOf } from "./SalesLog";
import { ACT, Note, PickChips } from "./ui";
import { useSales } from "./useSales";

type Result = "" | "met" | "absent";

export function LogPage({
  rows,
  onClose,
  onOpenOffice,
  onExport,
}: {
  rows: Row[];
  onClose: () => void;
  onOpenOffice: (id: string) => void;
  onExport: (records: SalesRecord[], name: string) => void;
}) {
  const sales = useSales();
  const records = useMemo(() => sales?.records ?? [], [sales?.records]);
  const today = sales?.today ?? "";
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [who, setWho] = useState("");
  const [result, setResult] = useState<Result>("");
  const [q, setQ] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  // 開いている間は後ろの画面を動かさない
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  const byNo = useMemo(() => {
    const m = new Map<string, Row>();
    for (const o of rows) for (const n of officeNos(o)) if (!m.has(n)) m.set(n, o);
    return m;
  }, [rows]);
  /** 記録のある月（新しい順）と件数 */
  const months = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of records) m.set(r.date.slice(0, 7), (m.get(r.date.slice(0, 7)) ?? 0) + 1);
    if (!m.has(thisMonth)) m.set(thisMonth, 0);
    return [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
  }, [records, thisMonth]);
  const oldest = months[months.length - 1]?.[0] ?? thisMonth;

  const key = searchKey(q.trim());
  const searching = key.length > 0;
  /** 言葉で探すときは全部の月から。そうでなければ選んだ月 */
  const base = useMemo(() => {
    const list = searching
      ? records.filter((r) => searchKey([r.officeName, r.person, r.handed, r.note, r.followup, r.by].filter(Boolean).join(" ")).includes(key))
      : records.filter((r) => r.date.startsWith(month));
    return list.sort(newestFirst);
  }, [records, month, key, searching]);
  const names = useMemo(() => [...new Set(base.map((r) => r.by).filter((x): x is string => !!x))], [base]);
  const byWho = who ? base.filter((r) => r.by === who) : base;
  const list = result ? byWho.filter((r) => (result === "absent" ? r.absent : !r.absent)) : byWho;
  const sum = useMemo(() => monthSummary(byWho), [byWho]);
  const days = useMemo(() => {
    const m = new Map<string, SalesRecord[]>();
    for (const r of list) m.set(r.date, [...(m.get(r.date) ?? []), r]);
    return [...m.entries()];
  }, [list]);

  if (!sales) return null;
  /** 間違えて付けた記録・試しに付けた記録を消す（ほかの人の画面からも消える） */
  const del = async (r: SalesRecord) => {
    if (!window.confirm(`${fmtDay(r.date, today)}の${r.officeName}の記録を消します。よろしいですか？\n（ほかの人の画面からも消えます。元に戻せません）`)) return;
    setBusyId(r.id);
    try {
      await sales.remove(r.id);
      sales.notify("記録を消しました");
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };
  const pickMonth = (m: string) => {
    setMonth(m);
    setWho("");
    setResult("");
  };
  const NAV = "grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-white/12 bg-white/[0.04] text-xl font-bold disabled:opacity-30";
  const showYear = (d: string) => (d.slice(0, 4) !== today.slice(0, 4) ? `${Number(d.slice(0, 4))}年` : "");

  return (
    <div className="fixed inset-0 z-[3000] overflow-y-auto overscroll-contain bg-[#071015]" role="dialog" aria-modal="true" aria-label="月ごとの記録">
      <div className="mx-auto max-w-6xl px-4 pb-10">
        <header className="sticky top-0 z-10 -mx-4 flex items-center gap-2 border-b border-white/10 bg-[#071015]/95 px-4 pb-2.5 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-md">
          <button type="button" onClick={onClose} className={`${ACT} py-2`} aria-label="戻る">
            ‹ 戻る
          </button>
          <p className="flex-1 text-center text-base font-bold">月ごとの記録</p>
          <span className="w-[4.5rem]" aria-hidden="true" />
        </header>

        <div className="grid gap-4 pt-3 lg:grid-cols-[minmax(300px,360px)_1fr] lg:items-start">
          {/* ---------- 左：月・絞り込み・まとめ ---------- */}
          <aside className="grid gap-2.5 lg:sticky lg:top-[72px]">
            <label className="relative block">
              <span className="sr-only">記録を探す</span>
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="事業所名・担当者・内容で探す"
                className="w-full rounded-xl border border-white/12 bg-white/[0.05] px-3.5 py-2.5 text-[15px] outline-none placeholder:text-muted/70 focus:border-accent/60"
              />
            </label>

            {!searching && (
              <div className="grid gap-1.5">
                <div className="flex items-center gap-2">
                  <button type="button" className={NAV} onClick={() => pickMonth(shiftMonth(month, -1))} disabled={month <= oldest} aria-label="前の月">
                    ‹
                  </button>
                  <select
                    value={month}
                    onChange={(e) => pickMonth(e.target.value)}
                    aria-label="月を選ぶ"
                    className="h-11 min-w-0 flex-1 rounded-xl border border-white/12 bg-white/[0.04] px-3 text-center text-[17px] font-bold tabular-nums outline-none"
                  >
                    {!months.some(([m]) => m === month) && <option value={month}>{fmtMonth(month)}（0件）</option>}
                    {months.map(([m, n]) => (
                      <option key={m} value={m}>
                        {fmtMonth(m)}（{n}件）
                      </option>
                    ))}
                  </select>
                  <button type="button" className={NAV} onClick={() => pickMonth(shiftMonth(month, 1))} disabled={month >= thisMonth} aria-label="次の月">
                    ›
                  </button>
                </div>
                {month !== thisMonth && (
                  <button type="button" className="justify-self-center text-xs text-accent underline underline-offset-2" onClick={() => pickMonth(thisMonth)}>
                    今月に戻る
                  </button>
                )}
              </div>
            )}

            {names.length > 1 && (
              <PickChips label="記録した人" options={[{ value: "", label: "全員" }, ...names.map((n) => ({ value: n, label: n }))]} value={who} onChange={setWho} />
            )}
            {byWho.length > 0 && (
              <PickChips
                label="結果"
                options={[
                  { value: "" as Result, label: `全部（${byWho.length}）` },
                  { value: "met" as Result, label: `会えた（${sum.met}）`, color: STATUS_INFO.met.color },
                  { value: "absent" as Result, label: `不在（${sum.absent}）`, color: STATUS_INFO.absent.color },
                ]}
                value={result}
                onChange={setResult}
              />
            )}

            {!searching && byWho.length > 0 && (
              <div className="card grid gap-1.5 px-3.5 py-3 text-[13px]">
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div>
                    <b className="block text-[22px] leading-tight tabular-nums">{sum.count}</b>
                    <span className="text-[11px] text-muted">記録</span>
                  </div>
                  <div>
                    <b className="block text-[22px] leading-tight tabular-nums" style={{ color: STATUS_INFO.met.color }}>
                      {sum.met}
                    </b>
                    <span className="text-[11px] text-muted">会えた</span>
                  </div>
                  <div>
                    <b className="block text-[22px] leading-tight tabular-nums" style={{ color: STATUS_INFO.absent.color }}>
                      {sum.absent}
                    </b>
                    <span className="text-[11px] text-muted">不在</span>
                  </div>
                </div>
                <p className="text-xs text-muted">回った事業所：{sum.offices}か所</p>
                {sum.handed.length > 0 && (
                  <p className="text-xs">
                    <span className="text-muted">渡した物：</span>
                    {sum.handed.map(([h, n]) => `${h} ${n}`).join("・")}
                  </p>
                )}
                {!who && sum.by.length > 1 && (
                  <p className="text-xs">
                    <span className="text-muted">記録した人：</span>
                    {sum.by.map(([b, n]) => `${b} ${n}件`).join("・")}
                  </p>
                )}
                <ReportButtons month={month} by={who} onCsv={() => onExport(byWho, `${month}${who ? `_${who}` : ""}`)} />
              </div>
            )}
          </aside>

          {/* ---------- 右：記録（日ごと） ---------- */}
          <main className="grid content-start gap-3">
            {searching && (
              <p className="text-[13px] text-muted">
                「{q.trim()}」の記録：全部の月から <b className="text-[#e2e8f0]">{list.length}</b> 件
              </p>
            )}
            {!sales.records ? (
              <Note>記録を読み込んでいます…</Note>
            ) : list.length === 0 ? (
              <Note>
                {searching
                  ? "見つかりませんでした。言葉を短くしてみてください。"
                  : records.length
                    ? `${fmtMonth(month)}の記録はありません。`
                    : "まだ記録がありません。事業所の「＋ 記録」から始めてください。"}
              </Note>
            ) : (
              days.map(([day, rs]) => (
                <section key={day} className="grid gap-1.5" aria-label={fmtDay(day, today)}>
                  <h3 className="flex items-baseline gap-2 border-b border-white/10 px-1 pb-1 text-[15px] font-bold">
                    {showYear(day)}
                    {fmtDay(day, today)}
                    <span className="text-xs font-normal text-muted">
                      {daysBetween(day, today) <= 7 ? `${relDay(day, today)}・` : ""}
                      {rs.length}件
                    </span>
                  </h3>
                  <ol className="grid gap-1.5">
                    {rs.map((r) => {
                      const o = r.nos.map((n) => byNo.get(n)).find(Boolean);
                      const color = STATUS_INFO[r.absent ? "absent" : "met"].color;
                      return (
                        <li key={r.id} className="card grid gap-1 border-l-[3px] px-3.5 py-2.5 text-[14px]" style={{ borderLeftColor: color }}>
                          <div className="flex flex-wrap items-baseline gap-x-2">
                            {r.time && <span className="text-[13px] tabular-nums text-muted">{r.time}</span>}
                            {o ? (
                              <button
                                type="button"
                                className="min-w-0 text-left text-[15px] font-bold underline-offset-2 hover:underline"
                                onClick={() => onOpenOffice(o.id)}
                              >
                                {r.officeName}
                              </button>
                            ) : (
                              <span className="text-[15px] font-bold">
                                {r.officeName}
                                <span className="ml-1 text-[11px] font-normal text-muted">（今の公表データに見つからない事業所）</span>
                              </span>
                            )}
                            {r.absent && <span className="rounded bg-[#facc15]/15 px-1.5 text-[11px] font-bold text-[#facc15]">不在</span>}
                            <span className="ml-auto text-xs text-muted">{r.by}</span>
                          </div>
                          {r.person && (
                            <p className="text-[13px]">
                              <span className="text-muted">{r.absent ? "会えなかった担当者" : "担当者"}：</span>
                              {r.person}
                            </p>
                          )}
                          {r.handed && (
                            <div className="flex flex-wrap items-center gap-1 text-[13px]">
                              <span className="text-muted">渡した物：</span>
                              {splitList(r.handed).map((h) => (
                                <span key={h} className="rounded-md bg-accent/[0.12] px-1.5 text-xs font-bold">
                                  ✓ {h}
                                </span>
                              ))}
                            </div>
                          )}
                          {r.note && <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed">{r.note}</p>}
                          {r.followup && (
                            <p className="whitespace-pre-wrap break-words rounded-lg bg-white/[0.04] px-2.5 py-1.5 text-[13px] leading-relaxed">
                              <span className="text-xs font-bold text-muted">申し送り：</span>
                              {r.followup}
                            </p>
                          )}
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                            <button
                              type="button"
                              className="rounded-md border border-white/15 bg-white/[0.04] px-2.5 py-1 text-[12px] font-bold hover:bg-white/10"
                              onClick={() =>
                                sales.openRecord({ targets: [{ name: r.officeName, nos: r.nos }], initial: r, people: peopleOf(o ? sales.byOffice.get(o.id) : undefined) })
                              }
                            >
                              直す
                            </button>
                            <button
                              type="button"
                              className="rounded-md border border-[#f43f5e]/35 bg-[#f43f5e]/[0.08] px-2.5 py-1 text-[12px] font-bold text-[#fda4af] hover:bg-[#f43f5e]/20 disabled:opacity-50"
                              disabled={busyId === r.id}
                              onClick={() => del(r)}
                            >
                              {busyId === r.id ? "消しています…" : "消す"}
                            </button>
                            <span className="ml-auto">
                              <VisitPdfLinks r={r} />
                            </span>
                          </div>
                        </li>
                      );
                    })}
                  </ol>
                </section>
              ))
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
