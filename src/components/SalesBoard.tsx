"use client";

/**
 * 「営業」タブ：ケアマネ（居宅介護支援）・相談員（相談支援）への営業を、全員の記録から見渡す
 *
 *  - 上の数字：まだ行っていない／行ったが不在／営業を行った／今月の記録
 *  - 一覧の見方：まだ → 不在 → 営業を行った → 全部 → 月ごとの記録（月を選んで、その月の全員の記録を日ごとに）
 *    （予定日・しばらく連絡なし は使わない。行ったか・まだか だけ分かればよい。2026-12-05、ユーザーの指示）
 *  - 各行から、記録の画面（全画面）を開く・詳細を開く・電話
 *  - 記録を CSV（Excel）で書き出す
 *
 * 不在・営業を行ったは、距離の絞り込みに関係なく、記録のある事業所を全部出す（遠くの記録を見落とさないため）。
 * まだ・全部は、選んだ距離の中の、選んだ種類（居宅介護支援・相談支援）だけ。
 */

import { useMemo, useState } from "react";
import { categoryColor, digitsOnly, formatDistance } from "@/lib/offices";
import {
  daysBetween,
  fmtDay,
  fmtMonth,
  kindLabel,
  monthSummary,
  newestFirst,
  officeNos,
  relDay,
  shiftMonth,
  splitList,
  STATUS_INFO,
  statusOf,
  toCsv,
  type SalesRecord,
  type SalesStatus,
} from "@/lib/sales";
import type { Row } from "./OfficeList";
import { peopleOf, SalesLine, StatusBadge } from "./SalesLog";
import { ACT, ACT_MAIN, Note, PickChips } from "./ui";
import { useSales } from "./useSales";
import { reportFileName } from "@/lib/report";

export type SalesView = "never" | "absent" | "met" | "all" | "log";
export type SalesTargetCat = "both" | "cm" | "cs";

export const SALES_TARGETS: { value: SalesTargetCat; label: string }[] = [
  { value: "both", label: "両方" },
  { value: "cm", label: "ケアマネ（居宅）" },
  { value: "cs", label: "相談支援" },
];

const SHOW = 30;

export function isSalesTarget(o: Row, t: SalesTargetCat): boolean {
  return t === "both" ? o.categories.includes("cm") || o.categories.includes("cs") : o.categories.includes(t);
}

/** 「営業」タブで扱う事業所（地図の点にも使う） */
export function salesOffices(rows: Row[], hasRecords: (id: string) => boolean, t: SalesTargetCat, radiusKm: number): Row[] {
  return rows.filter(
    (o) => !o.self && (hasRecords(o.id) || (isSalesTarget(o, t) && o.distance != null && o.distance <= radiusKm + 1e-9)),
  );
}

export function SalesBoard({
  rows,
  target,
  radiusKm,
  view,
  onView,
  highlightId,
  onFocus,
  onOpenOffice,
}: {
  rows: Row[];
  target: SalesTargetCat;
  radiusKm: number;
  view: SalesView;
  onView: (v: SalesView) => void;
  highlightId: string | null;
  onFocus: (id: string) => void;
  onOpenOffice: (id: string) => void;
}) {
  const sales = useSales();
  const [shown, setShown] = useState(SHOW);

  const today = sales?.today ?? "";
  const byOffice = sales?.byOffice;

  const base = useMemo(
    () => salesOffices(rows, (id) => !!byOffice?.has(id), target, radiusKm),
    [rows, byOffice, target, radiusKm],
  );
  const statusById = useMemo(() => {
    const m = new Map<string, SalesStatus>();
    for (const o of base) m.set(o.id, statusOf(byOffice?.get(o.id)));
    return m;
  }, [base, byOffice]);

  const inScope = (o: Row) => isSalesTarget(o, target) && o.distance != null && o.distance <= radiusKm + 1e-9;
  const near = (a: Row, b: Row) => (a.distance ?? 99) - (b.distance ?? 99);

  const lists = useMemo(() => {
    const s = (o: Row) => byOffice?.get(o.id);
    const absent = base.filter((o) => statusById.get(o.id) === "absent").sort(near);
    const met = base.filter((o) => statusById.get(o.id) === "met").sort(near);
    const never = base.filter((o) => !s(o)?.lastContact && inScope(o)).sort(near);
    const all = base.filter(inScope).sort(near);
    return { never, absent, met, all };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, byOffice, statusById, target, radiusKm]);

  const month = today.slice(0, 7);
  const monthRecords = useMemo(() => (sales?.records ?? []).filter((r) => r.date.startsWith(month)), [sales?.records, month]);

  if (!sales) return null;

  /** 記録を CSV（Excel）で書き出す。name はファイル名の後ろ（日付や月） */
  const exportCsv = (records: SalesRecord[] = sales.records ?? [], name = today) => {
    const byNo = new Map<string, Row>();
    for (const o of rows) for (const n of officeNos(o)) if (!byNo.has(n)) byNo.set(n, o);
    const csv = toCsv(records, (r) => {
      const o = r.nos.map((n) => byNo.get(n)).find(Boolean);
      return { address: o?.address, tel: o?.tel };
    });
    const blob = new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `営業の記録_${name}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const tiles: { view: SalesView; label: string; n: number; color: string }[] = [
    { view: "never", label: STATUS_INFO.never.label, n: lists.never.length, color: STATUS_INFO.never.color },
    { view: "absent", label: STATUS_INFO.absent.label, n: lists.absent.length, color: STATUS_INFO.absent.color },
    { view: "met", label: STATUS_INFO.met.label, n: lists.met.length, color: STATUS_INFO.met.color },
    { view: "log", label: `${Number(month.slice(5))}月の記録`, n: monthRecords.length, color: "#2ef2d0" },
  ];

  const listOf: Record<Exclude<SalesView, "log">, Row[]> = lists;
  const current = view === "log" ? [] : listOf[view];
  const emptyText: Record<SalesView, string> = {
    never: "この範囲の事業所には、全部営業に行っています。距離を広げてみてください。",
    absent: "不在のままの事業所はありません。",
    met: "まだ営業を行った事業所はありません。「＋ 記録」から始めてください。",
    all: "この範囲に事業所がありません。距離を広げてみてください。",
    log: "まだ記録がありません。事業所の「記録を付ける」から始めてください。",
  };

  return (
    <section className="grid gap-2" aria-label="営業">
      {sales.error && (
        <Note title="営業の記録を読み込めませんでした">
          {sales.error}
          {sales.records ? "（前に読んだ記録を出しています）" : ""}
          <button type="button" onClick={sales.reload} className="ml-2 font-bold text-accent underline underline-offset-2">
            読み直す
          </button>
        </Note>
      )}

      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4 lg:grid-cols-2">
        {tiles.map((t) => (
          <button
            key={t.view}
            type="button"
            onClick={() => {
              onView(t.view);
              setShown(SHOW);
            }}
            className={`card card-hover grid gap-0.5 px-3 py-2 text-left ${view === t.view ? "card-on" : ""}`}
          >
            <span className="flex items-start gap-1.5 text-[11px] leading-snug text-muted">
              <span className="mt-1 h-2 w-2 shrink-0 rounded-full" style={{ background: t.color }} />
              {t.label}
            </span>
            <b className="text-[22px] leading-none tabular-nums">{sales.records ? t.n : "…"}</b>
          </button>
        ))}
      </div>

      <PickChips
        label="一覧"
        options={[
          { value: "never" as SalesView, label: `まだ（${lists.never.length}）` },
          { value: "absent" as SalesView, label: `不在（${lists.absent.length}）` },
          { value: "met" as SalesView, label: `営業を行った（${lists.met.length}）` },
          { value: "all" as SalesView, label: `全部（${lists.all.length}）` },
          { value: "log" as SalesView, label: "月ごとの記録" },
        ]}
        value={view}
        onChange={(v) => {
          onView(v);
          setShown(SHOW);
        }}
      />

      {!sales.records && !sales.error && (
        <div className="grid gap-1.5" role="status" aria-label="営業の記録を読み込んでいます">
          {[0, 1, 2].map((i) => (
            <div key={i} className="shimmer h-[72px] rounded-2xl" />
          ))}
        </div>
      )}

      {sales.records && view === "log" && <LogList records={sales.records} rows={rows} today={today} onOpenOffice={onOpenOffice} onExport={exportCsv} />}

      {sales.records && view !== "log" && (
        <>
          {current.length === 0 ? (
            <Note>{emptyText[view]}</Note>
          ) : (
            <ol className="grid gap-1.5">
              {current.slice(0, shown).map((o) => {
                const s = byOffice?.get(o.id);
                const st = statusById.get(o.id) ?? "never";
                const cat = o.categories.includes("cm") ? "cm" : o.categories.includes("cs") ? "cs" : o.categories[0];
                return (
                  <li
                    key={o.id}
                    id={`sb-${o.id}`}
                    className={`card card-hover grid gap-1 px-3 py-2 ${highlightId === o.id ? "card-on" : ""}`}
                  >
                    <div className="grid grid-cols-[1fr_auto] items-start gap-x-2.5">
                      <button type="button" onClick={() => onFocus(o.id)} className="min-w-0 text-left">
                        <span className="block break-words text-[14px] font-bold leading-snug">
                          <span className="mr-1.5 inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: categoryColor(cat) }} />
                          {o.name}
                        </span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                          <StatusBadge status={st} />
                          <SalesLine s={s} today={today} />
                        </span>
                      </button>
                      <span className="whitespace-nowrap text-sm tabular-nums">{formatDistance(o.distance)}</span>
                    </div>
                    <p className="break-words text-xs text-muted">{o.address}</p>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        className={`${ACT} ${ACT_MAIN} py-1.5 text-xs`}
                        onClick={() => sales.openRecord({ targets: [{ name: o.name, nos: officeNos(o) }], people: peopleOf(s) })}
                      >
                        ＋ 記録
                      </button>
                      {o.tel && (
                        <a className={`${ACT} py-1 text-xs`} href={`tel:${digitsOnly(o.tel)}`}>
                          電話
                        </a>
                      )}
                      <button type="button" className={`${ACT} py-1 text-xs`} onClick={() => onOpenOffice(o.id)}>
                        詳細・過去の記録
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {current.length > shown && (
            <button
              type="button"
              onClick={() => setShown((n) => n + SHOW)}
              className="w-full rounded-2xl border border-dashed border-accent/30 bg-accent/[0.04] py-2.5 text-sm font-bold text-accent transition-colors hover:bg-accent/10"
            >
              さらに表示（残り {current.length - shown} か所）
            </button>
          )}
        </>
      )}

      <div className="mt-3 grid gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] p-3 text-xs text-muted">
        <p className="flex flex-wrap gap-x-3 gap-y-1">
          {(Object.keys(STATUS_INFO) as SalesStatus[]).map((k) => (
            <span key={k} className="inline-flex items-center gap-1">
              <span className="h-2.5 w-2.5 rounded-full ring-2 ring-white/70" style={{ background: STATUS_INFO[k].color }} />
              {STATUS_INFO[k].label}
            </span>
          ))}
        </p>
        <p className="leading-relaxed">
          地図の点の色は、その事業所に営業に行ったか・まだかです（不在だけの所は黄色。あとで会えたら緑になります）。
        </p>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={ACT} onClick={() => exportCsv()} disabled={!sales.records?.length}>
            記録を CSV（Excel）で書き出す
          </button>
          <form method="post" action="/api/logout">
            <button type="submit" className={ACT}>
              ログアウト
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}

/**
 * 月ごとの記録：月を選んで、その月の全員の記録を日ごとにまとめて出す。記録した人で絞れる。
 * 上に、その月のまとめ（回った数・会えた／不在・渡した物・記録した人ごと）を出す
 */
function LogList({
  records,
  rows,
  today,
  onOpenOffice,
  onExport,
}: {
  records: SalesRecord[];
  rows: Row[];
  today: string;
  onOpenOffice: (id: string) => void;
  onExport: (records: SalesRecord[], name: string) => void;
}) {
  const thisMonth = today.slice(0, 7);
  const [month, setMonth] = useState(thisMonth);
  const [who, setWho] = useState("");
  const byNo = useMemo(() => {
    const m = new Map<string, Row>();
    for (const o of rows) for (const n of officeNos(o)) if (!m.has(n)) m.set(n, o);
    return m;
  }, [rows]);
  /** 記録のある月（新しい順）と、それぞれの件数 */
  const months = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of records) m.set(r.date.slice(0, 7), (m.get(r.date.slice(0, 7)) ?? 0) + 1);
    return m;
  }, [records]);
  const oldest = useMemo(() => [...months.keys()].sort()[0] ?? thisMonth, [months, thisMonth]);
  const inMonth = useMemo(() => records.filter((r) => r.date.startsWith(month)).sort(newestFirst), [records, month]);
  const names = useMemo(() => [...new Set(inMonth.map((r) => r.by).filter((x): x is string => !!x))], [inMonth]);
  const list = who ? inMonth.filter((r) => r.by === who) : inMonth;
  const sum = useMemo(() => monthSummary(list), [list]);
  const days = useMemo(() => {
    const m = new Map<string, SalesRecord[]>();
    for (const r of list) m.set(r.date, [...(m.get(r.date) ?? []), r]);
    return [...m.entries()];
  }, [list]);

  if (!records.length) return <Note>まだ記録がありません。事業所の「＋ 記録」から始めてください。</Note>;
  const go = (n: number) => {
    setMonth((m) => shiftMonth(m, n));
    setWho("");
  };
  const NAV = "grid h-10 w-10 place-items-center rounded-xl border border-white/12 bg-white/[0.04] text-lg font-bold disabled:opacity-30";

  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-2">
        <button type="button" className={NAV} onClick={() => go(-1)} disabled={month <= oldest} aria-label="前の月">
          ‹
        </button>
        <p className="flex-1 text-center text-[17px] font-bold tabular-nums">
          {fmtMonth(month)}
          <span className="ml-2 text-xs font-normal text-muted">{months.get(month) ?? 0}件</span>
        </p>
        <button type="button" className={NAV} onClick={() => go(1)} disabled={month >= thisMonth} aria-label="次の月">
          ›
        </button>
      </div>
      {month !== thisMonth && (
        <button type="button" className="justify-self-center text-xs text-accent underline underline-offset-2" onClick={() => { setMonth(thisMonth); setWho(""); }}>
          今月に戻る
        </button>
      )}

      {names.length > 1 && (
        <PickChips label="記録した人" options={[{ value: "", label: "全員" }, ...names.map((n) => ({ value: n, label: n }))]} value={who} onChange={setWho} />
      )}

      {list.length === 0 ? (
        <Note>{fmtMonth(month)}の記録はありません。</Note>
      ) : (
        <>
          <div className="card grid gap-1.5 px-3 py-2.5 text-[13px]">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div>
                <b className="block text-[20px] leading-tight tabular-nums">{sum.count}</b>
                <span className="text-[11px] text-muted">記録</span>
              </div>
              <div>
                <b className="block text-[20px] leading-tight tabular-nums" style={{ color: STATUS_INFO.met.color }}>
                  {sum.met}
                </b>
                <span className="text-[11px] text-muted">会えた</span>
              </div>
              <div>
                <b className="block text-[20px] leading-tight tabular-nums" style={{ color: STATUS_INFO.absent.color }}>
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
            <ReportButtons month={month} by={who} onCsv={() => onExport(list, `${month}${who ? `_${who}` : ""}`)} />
          </div>

          {days.map(([day, rs]) => (
            <section key={day} className="grid gap-1" aria-label={fmtDay(day, today)}>
              <h3 className="sticky top-0 z-[1] flex items-baseline gap-2 bg-[#0b141b]/90 px-1 py-1 text-[13px] font-bold backdrop-blur-sm">
                {fmtDay(day, today)}
                <span className="text-[11px] font-normal text-muted">
                  {daysBetween(day, today) <= 7 ? `${relDay(day, today)}・` : ""}
                  {rs.length}件
                </span>
              </h3>
              <ol className="grid gap-1">
                {rs.map((r) => {
                  const o = r.nos.map((n) => byNo.get(n)).find(Boolean);
                  const color = STATUS_INFO[r.absent ? "absent" : "met"].color;
                  return (
                    <li key={r.id} className="card grid gap-0.5 border-l-2 px-3 py-2 text-[13px]" style={{ borderLeftColor: color }}>
                      <div className="flex flex-wrap items-baseline gap-x-2">
                        {r.time && <span className="text-xs tabular-nums text-muted">{r.time}</span>}
                        {o ? (
                          <button type="button" className="min-w-0 text-left font-bold underline-offset-2 hover:underline" onClick={() => onOpenOffice(o.id)}>
                            {r.officeName}
                          </button>
                        ) : (
                          <span className="font-bold">
                            {r.officeName}
                            <span className="ml-1 text-[11px] font-normal text-muted">（今の公表データに見つからない事業所）</span>
                          </span>
                        )}
                        {r.kind !== "visit" && <span className="text-xs font-bold">{kindLabel(r.kind)}</span>}
                        {r.absent && <span className="rounded bg-[#facc15]/15 px-1 text-[11px] font-bold text-[#facc15]">不在</span>}
                        <span className="ml-auto text-[11px] text-muted">{r.by}</span>
                      </div>
                      {r.person && (
                        <p className="text-xs">
                          <span className="text-muted">{r.absent ? "会えなかった担当者" : "担当者"}：</span>
                          {r.person}
                        </p>
                      )}
                      {r.handed && (
                        <p className="text-xs">
                          <span className="text-muted">渡した物：</span>
                          {splitList(r.handed).join("・")}
                        </p>
                      )}
                      {r.note && <p className="whitespace-pre-wrap break-words text-xs">{r.note}</p>}
                    </li>
                  );
                })}
              </ol>
            </section>
          ))}
        </>
      )}
    </div>
  );
}

/**
 * 営業活動報告書（PDF）を作る・見る・保存する・共有する。
 * PDF はサーバー（/api/report）が作る。共有は端末の共有シート（メール・LINE・AirDrop など）を使う
 */
function ReportButtons({ month, by, onCsv }: { month: string; by: string; onCsv: () => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const name = reportFileName(month, by || undefined);
  const canShare = typeof navigator !== "undefined" && typeof navigator.canShare === "function";

  const getPdf = async (): Promise<File> => {
    const r = await fetch(`/api/report?month=${month}${by ? `&by=${encodeURIComponent(by)}` : ""}`, { cache: "no-store" });
    if (r.status === 401) {
      window.location.assign(new URL("/login", window.location.href));
      throw new Error("ログインし直してください");
    }
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? `報告書を作れませんでした（${r.status}）`);
    return new File([await r.blob()], name, { type: "application/pdf" });
  };
  const run = (key: string, fn: (f: File) => Promise<void> | void) => async () => {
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
  const open = run("open", (f) => {
    const url = URL.createObjectURL(f);
    if (!window.open(url, "_blank", "noopener")) window.location.assign(url);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  });
  const download = run("dl", (f) => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(f);
    a.download = f.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  });
  const share = run("share", async (f) => {
    if (navigator.canShare?.({ files: [f] })) await navigator.share({ files: [f], title: f.name.replace(/\.pdf$/, "") });
    else throw new Error("この端末では共有できません。「ダウンロード」で保存してから送ってください");
  });

  return (
    <div className="grid gap-1.5 border-t border-white/10 pt-2">
      <p className="text-xs font-bold">
        営業活動報告書（PDF）
        <span className="ml-1 font-normal text-muted">{by ? `${by}さんの分` : "全員の分"}</span>
      </p>
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={`${ACT} ${ACT_MAIN} py-1.5 text-xs`} onClick={open} disabled={!!busy}>
          {busy === "open" ? "作っています…" : "開く"}
        </button>
        <button type="button" className={`${ACT} py-1.5 text-xs`} onClick={download} disabled={!!busy}>
          {busy === "dl" ? "作っています…" : "ダウンロード"}
        </button>
        {canShare && (
          <button type="button" className={`${ACT} py-1.5 text-xs`} onClick={share} disabled={!!busy}>
            {busy === "share" ? "作っています…" : "共有（メール・LINE など）"}
          </button>
        )}
        <button type="button" className="ml-auto text-[11px] text-muted underline underline-offset-2" onClick={onCsv}>
          CSV（Excel）
        </button>
      </div>
      {err && <p className="text-xs font-bold text-[#fb7185]">{err}</p>}
    </div>
  );
}
