"use client";

/**
 * 「営業」タブ：ケアマネ（居宅介護支援）・相談員（相談支援）への営業を、全員の記録から見渡す
 *
 *  - 上の数字：予定日が来た／しばらく連絡なし／まだ連絡していない／今月の連絡・紹介
 *  - 一覧の見方：予定 → しばらく連絡なし → まだ → 全部 → 記録の流れ（全員の記録を新しい順）
 *  - 各行から、その場で記録を付ける・詳細を開く・電話
 *  - 印を付けた所を、自社から近い順の道順（Googleマップ）で開く・名前と住所の一覧をコピー・まとめて記録
 *  - 記録を CSV（Excel）で書き出す
 *
 * 予定・しばらく連絡なしは、距離と種類の絞り込みに関係なく、記録のある事業所を全部出す（予定を見落とさないため）。
 * まだ・全部は、選んだ距離の中の、選んだ種類（居宅介護支援・相談支援）だけ。
 */

import { useMemo, useState } from "react";
import { categoryColor, digitsOnly, formatDistance, type LatLng } from "@/lib/offices";
import { MAX_WAYPOINTS, orderStops, routeUrl } from "@/lib/route";
import {
  daysBetween,
  fmtDay,
  kindLabel,
  newestFirst,
  officeNos,
  relDay,
  SALES_KINDS,
  splitList,
  STATUS_INFO,
  statusOf,
  toCsv,
  type SalesRecord,
  type SalesStatus,
} from "@/lib/sales";
import type { Row } from "./OfficeList";
import { peopleOf, SalesForm, SalesLine, StatusBadge } from "./SalesLog";
import { ACT, ACT_MAIN, Note, PickChips } from "./ui";
import { useSales } from "./useSales";

export type SalesView = "plan" | "stale" | "never" | "all" | "log";
export type SalesTargetCat = "both" | "cm" | "cs";

export const SALES_TARGETS: { value: SalesTargetCat; label: string }[] = [
  { value: "both", label: "両方" },
  { value: "cm", label: "ケアマネ（居宅）" },
  { value: "cs", label: "相談支援" },
];

export const STALE_OPTIONS = [
  { value: 30, label: "30日" },
  { value: 60, label: "60日" },
  { value: 90, label: "90日" },
];

const SHOW = 30;
/** まとめて記録できる数（API の上限と揃える） */
const MAX_SELECT = 50;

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
  center,
  view,
  onView,
  selected,
  onToggle,
  onClear,
  highlightId,
  onFocus,
  onOpenOffice,
  onStaleDays,
}: {
  rows: Row[];
  target: SalesTargetCat;
  radiusKm: number;
  center: LatLng;
  view: SalesView;
  onView: (v: SalesView) => void;
  selected: string[];
  onToggle: (id: string) => void;
  onClear: () => void;
  highlightId: string | null;
  onFocus: (id: string) => void;
  onOpenOffice: (id: string) => void;
  onStaleDays: (n: number) => void;
}) {
  const sales = useSales();
  const [shown, setShown] = useState(SHOW);
  const [openForm, setOpenForm] = useState<string | null>(null);
  const [bulk, setBulk] = useState(false);
  const [returnHome, setReturnHome] = useState(true);
  const [copied, setCopied] = useState(false);

  const today = sales?.today ?? "";
  const staleDays = sales?.staleDays ?? 60;
  const byOffice = sales?.byOffice;

  const base = useMemo(
    () => salesOffices(rows, (id) => !!byOffice?.has(id), target, radiusKm),
    [rows, byOffice, target, radiusKm],
  );
  const statusById = useMemo(() => {
    const m = new Map<string, SalesStatus>();
    for (const o of base) m.set(o.id, statusOf(byOffice?.get(o.id), today, staleDays));
    return m;
  }, [base, byOffice, today, staleDays]);

  const inScope = (o: Row) => isSalesTarget(o, target) && o.distance != null && o.distance <= radiusKm + 1e-9;
  const near = (a: Row, b: Row) => (a.distance ?? 99) - (b.distance ?? 99);

  const lists = useMemo(() => {
    const s = (o: Row) => byOffice?.get(o.id);
    const plan = base.filter((o) => s(o)?.next).sort((a, b) => (s(a)!.next! < s(b)!.next! ? -1 : s(a)!.next! > s(b)!.next! ? 1 : near(a, b)));
    const stale = base
      .filter((o) => statusById.get(o.id) === "stale")
      .sort((a, b) => (s(a)!.lastContact! < s(b)!.lastContact! ? -1 : 1));
    const never = base.filter((o) => !s(o)?.lastContact && inScope(o)).sort(near);
    const all = base.filter(inScope).sort(near);
    return { plan, stale, never, all };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, byOffice, statusById, target, radiusKm]);

  const month = today.slice(0, 7);
  const monthRecords = useMemo(() => (sales?.records ?? []).filter((r) => r.date.startsWith(month)), [sales?.records, month]);
  const due = lists.plan.filter((o) => (byOffice?.get(o.id)?.next ?? "9") <= today).length;

  if (!sales) return null;

  const rowById = new Map(rows.map((o) => [o.id, o]));
  const chosen = selected.map((id) => rowById.get(id)).filter((o): o is Row => !!o);
  const routable = orderStops(
    center,
    chosen.filter((o) => o.lat != null && o.lng != null).map((o) => ({ lat: o.lat as number, lng: o.lng as number, o })),
  );
  const url = routeUrl(center, routable, returnHome);
  const routeMax = returnHome ? MAX_WAYPOINTS : MAX_WAYPOINTS + 1;

  const copyList = async () => {
    const text = routable
      .map(({ o }, i) => [`${i + 1}. ${o.name}`, `   ${o.address}`, o.tel ? `   TEL ${o.tel}` : "", o.fax ? `   FAX ${o.fax}` : ""].filter(Boolean).join("\n"))
      .join("\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // コピーできない端末では何もしない
    }
  };

  const exportCsv = () => {
    const byNo = new Map<string, Row>();
    for (const o of rows) for (const n of officeNos(o)) if (!byNo.has(n)) byNo.set(n, o);
    const csv = toCsv(sales.records ?? [], (r) => {
      const o = r.nos.map((n) => byNo.get(n)).find(Boolean);
      return { address: o?.address, tel: o?.tel };
    });
    const blob = new Blob(["﻿", csv], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `営業の記録_${today}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const tiles: { view: SalesView; label: string; n: number; color: string }[] = [
    { view: "plan", label: "予定日が来た", n: due, color: STATUS_INFO.due.color },
    { view: "stale", label: `${staleDays}日以上 連絡なし`, n: lists.stale.length, color: STATUS_INFO.stale.color },
    { view: "never", label: "まだ連絡していない", n: lists.never.length, color: STATUS_INFO.never.color },
    { view: "log", label: `${Number(month.slice(5))}月の記録`, n: monthRecords.length, color: "#2ef2d0" },
  ];

  const listOf: Record<Exclude<SalesView, "log">, Row[]> = lists;
  const current = view === "log" ? [] : listOf[view];
  const emptyText: Record<SalesView, string> = {
    plan: "次の予定日が入っている事業所はありません。記録を付けるときに「次の予定」を入れると、ここに並びます。",
    stale: `最後の連絡から${staleDays}日を過ぎた事業所はありません。`,
    never: "この範囲の事業所には、全部連絡しています。距離を広げてみてください。",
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
            <span className="flex items-center gap-1.5 text-[11px] text-muted">
              <span className="h-2 w-2 rounded-full" style={{ background: t.color }} />
              {t.label}
            </span>
            <b className="text-[22px] leading-none tabular-nums">{sales.records ? t.n : "…"}</b>
          </button>
        ))}
      </div>

      <PickChips
        label="一覧"
        options={[
          { value: "plan" as SalesView, label: `予定（${lists.plan.length}）` },
          { value: "stale" as SalesView, label: `連絡なし（${lists.stale.length}）` },
          { value: "never" as SalesView, label: `まだ（${lists.never.length}）` },
          { value: "all" as SalesView, label: `全部（${lists.all.length}）` },
          { value: "log" as SalesView, label: "記録の流れ" },
        ]}
        value={view}
        onChange={(v) => {
          onView(v);
          setShown(SHOW);
        }}
      />
      {view === "stale" && <PickChips label="しばらく＝" options={STALE_OPTIONS} value={staleDays} onChange={onStaleDays} />}

      {!sales.records && !sales.error && (
        <div className="grid gap-1.5" role="status" aria-label="営業の記録を読み込んでいます">
          {[0, 1, 2].map((i) => (
            <div key={i} className="shimmer h-[72px] rounded-2xl" />
          ))}
        </div>
      )}

      {sales.records && view === "log" && <LogList records={sales.records} rows={rows} today={today} onOpenOffice={onOpenOffice} />}

      {sales.records && view !== "log" && (
        <>
          {current.length === 0 ? (
            <Note>{emptyText[view]}</Note>
          ) : (
            <ol className="grid gap-1.5">
              {current.slice(0, shown).map((o) => {
                const s = byOffice?.get(o.id);
                const on = selected.includes(o.id);
                const st = statusById.get(o.id) ?? "never";
                const cat = o.categories.includes("cm") ? "cm" : o.categories.includes("cs") ? "cs" : o.categories[0];
                return (
                  <li
                    key={o.id}
                    id={`sb-${o.id}`}
                    className={`card card-hover grid gap-1 px-3 py-2 ${highlightId === o.id ? "card-on" : on ? "border-accent/50" : ""}`}
                  >
                    <div className="grid grid-cols-[auto_1fr_auto] items-start gap-x-2.5">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={on}
                        aria-label={`${o.name}に印を付ける`}
                        disabled={!on && selected.length >= MAX_SELECT}
                        onClick={() => onToggle(o.id)}
                        className={`mt-0.5 grid h-6 w-6 place-items-center rounded-md border-2 text-sm font-bold ${on ? "border-transparent bg-grad" : "border-white/25 bg-transparent text-transparent"} disabled:opacity-40`}
                      >
                        ✓
                      </button>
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
                    <p className="break-words pl-[34px] text-xs text-muted">{o.address}</p>
                    <div className="flex flex-wrap gap-1.5 pl-[34px]">
                      <button type="button" className={`${ACT} ${openForm === o.id ? "" : ACT_MAIN} py-1 text-xs`} onClick={() => setOpenForm((c) => (c === o.id ? null : o.id))}>
                        {openForm === o.id ? "閉じる" : "＋ 記録"}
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
                    {openForm === o.id && (
                      <div className="pl-[34px]">
                        <SalesForm targets={[{ name: o.name, nos: officeNos(o) }]} people={peopleOf(s)} onDone={() => setOpenForm(null)} />
                      </div>
                    )}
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

      {selected.length > 0 && (
        <div className="card card-hero sticky bottom-0 z-10 grid gap-1.5 bg-[#0b141b]/95! px-3 py-2 backdrop-blur-md">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
            <b>{chosen.length}か所に印</b>
            <label className="flex items-center gap-1 text-xs">
              <input type="checkbox" checked={returnHome} onChange={(e) => setReturnHome(e.target.checked)} />
              最後に自社へ戻る
            </label>
            <button
              type="button"
              onClick={() => {
                onClear();
                setBulk(false);
              }}
              className="ml-auto text-xs text-muted underline underline-offset-2"
            >
              解除
            </button>
          </div>
          {routable.length > routeMax && <p className="text-[11px] text-muted">道順は近い順に{routeMax}か所までです（Googleマップの決まり）。</p>}
          <div className="flex flex-wrap gap-1.5">
            {url && (
              <a className={`${ACT} ${ACT_MAIN}`} target="_blank" rel="noopener" href={url}>
                道順を開く（Googleマップ）
              </a>
            )}
            <button type="button" className={ACT} onClick={copyList}>
              {copied ? "コピーしました" : "一覧をコピー"}
            </button>
            <button type="button" className={ACT} onClick={() => setBulk((v) => !v)} aria-expanded={bulk}>
              まとめて記録
            </button>
          </div>
          {bulk && (
            <div className="max-h-[60dvh] overflow-y-auto">
              <SalesForm
                targets={chosen.map((o) => ({ name: o.name, nos: officeNos(o) }))}
                onDone={() => {
                  setBulk(false);
                }}
              />
            </div>
          )}
        </div>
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
          地図の点の色は、その事業所への連絡の状態です。記録は営業担当の全員で共有しています（5分おきと、画面に戻ったときに、ほかの人の書き込みを確かめます）。
          利用者の氏名など、個人が分かることは書かないでください。
        </p>
        <div className="flex flex-wrap gap-1.5">
          <button type="button" className={ACT} onClick={exportCsv} disabled={!sales.records?.length}>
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

/** 記録の流れ：全員の記録を新しい順に。記録した人で絞れる */
function LogList({ records, rows, today, onOpenOffice }: { records: SalesRecord[]; rows: Row[]; today: string; onOpenOffice: (id: string) => void }) {
  const [who, setWho] = useState("");
  const [shown, setShown] = useState(50);
  const sorted = useMemo(
    () => [...records].sort(newestFirst),
    [records],
  );
  const names = useMemo(() => [...new Set(records.map((r) => r.by).filter((x): x is string => !!x))], [records]);
  const byNo = useMemo(() => {
    const m = new Map<string, Row>();
    for (const o of rows) for (const n of officeNos(o)) if (!m.has(n)) m.set(n, o);
    return m;
  }, [rows]);
  const list = who ? sorted.filter((r) => r.by === who) : sorted;
  if (!records.length) return <Note>まだ記録がありません。事業所の「記録」から始めてください。</Note>;
  return (
    <div className="grid gap-1.5">
      {names.length > 1 && (
        <PickChips label="記録した人" options={[{ value: "", label: "全員" }, ...names.map((n) => ({ value: n, label: n }))]} value={who} onChange={setWho} />
      )}
      <ol className="grid gap-1">
        {list.slice(0, shown).map((r) => {
          const o = r.nos.map((n) => byNo.get(n)).find(Boolean);
          const k = SALES_KINDS.find((x) => x.id === r.kind);
          return (
            <li key={r.id} className="card grid gap-0.5 border-l-2 px-3 py-2 text-[13px]" style={{ borderLeftColor: k?.color }}>
              <div className="flex flex-wrap items-baseline gap-x-2">
                <b className="tabular-nums">
                  {fmtDay(r.date, today)}
                  {r.time && <span className="ml-1 font-normal text-muted">{r.time}</span>}
                </b>
                <span className="text-[11px] text-muted">{daysBetween(r.date, today) <= 7 ? relDay(r.date, today) : ""}</span>
                <span className="text-xs font-bold" style={{ color: k?.color }}>{kindLabel(r.kind)}</span>
                {r.absent && <span className="rounded bg-white/10 px-1 text-[11px] font-bold text-muted">不在</span>}
                <span className="ml-auto text-[11px] text-muted">{r.by}</span>
              </div>
              {o ? (
                <button type="button" className="text-left font-bold underline-offset-2 hover:underline" onClick={() => onOpenOffice(o.id)}>
                  {r.officeName}
                </button>
              ) : (
                <p className="font-bold">
                  {r.officeName}
                  <span className="ml-1 text-[11px] font-normal text-muted">（今の公表データに見つからない事業所）</span>
                </p>
              )}
              {r.person && (
                <p className="text-xs">
                  <span className="text-muted">{r.kind === "referral" ? "紹介者" : r.absent ? "会えなかった担当者" : "担当者"}：</span>
                  {r.person}
                </p>
              )}
              {r.handed && (
                <p className="text-xs">
                  <span className="text-muted">{r.kind === "visit" ? "渡した物" : "送った物"}：</span>
                  {splitList(r.handed).join("・")}
                </p>
              )}
              {r.note && <p className="whitespace-pre-wrap break-words text-xs">{r.note}</p>}
              {r.next && <p className="text-xs text-muted">次の予定：{fmtDay(r.next, today)}</p>}
            </li>
          );
        })}
      </ol>
      {list.length > shown && (
        <button
          type="button"
          onClick={() => setShown((n) => n + 50)}
          className="w-full rounded-2xl border border-dashed border-accent/30 bg-accent/[0.04] py-2.5 text-sm font-bold text-accent transition-colors hover:bg-accent/10"
        >
          さらに表示（残り {list.length - shown} 件）
        </button>
      )}
    </div>
  );
}
