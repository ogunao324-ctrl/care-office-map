"use client";

/**
 * 営業の記録の入力欄と、事業所ごとの記録の一覧
 *  - SalesForm … 記録を付ける・直す（RecordPage の全画面の中に置く）
 *  - SalesLog  … 「さがす」の詳細・「営業」タブで、その事業所の記録を新しい順に出す
 *  - StatusBadge … 状態（予定日が来た・最近連絡した・しばらく連絡なし・まだ）の札
 */

import { useMemo, useState } from "react";
import {
  addDays,
  fmtDay,
  HANDED_PRESETS,
  joinList,
  relDay,
  SALES_KINDS,
  splitList,
  STATUS_INFO,
  statusOf,
  type OfficeSales,
  type SalesInput,
  type SalesKind,
  type SalesRecord,
  type SalesStatus,
} from "@/lib/sales";
import { VisitPdfLinks } from "./ReportButtons";
import { ACT, ACT_MAIN } from "./ui";
import { useSales } from "./useSales";

export type SalesTarget = { name: string; nos: string[] };

const FIELD = "field bg-transparent px-3 py-2 text-base outline-none placeholder:text-muted/60";
const INPUT = `${FIELD} w-full`;

/** チェックボックス（iPad で押しやすい大きさ） */
function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label
      className={`flex min-h-11 min-w-0 cursor-pointer select-none items-center gap-2.5 rounded-xl border px-3 py-2 text-[14px] font-bold leading-snug transition-colors ${
        checked ? "border-accent/60 bg-accent/[0.12] text-ink" : "border-white/12 bg-white/[0.03] text-ink/80"
      }`}
    >
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 shrink-0 accent-[#2ef2d0]" />
      <span className="min-w-0 break-keep">{children}</span>
    </label>
  );
}

function nowTime(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function SalesForm({
  targets,
  initial,
  people = [],
  onDone,
  page = false,
}: {
  targets: SalesTarget[];
  initial?: SalesRecord;
  /** この事業所でこれまでに挨拶した担当者（チェックするだけで入る） */
  people?: string[];
  onDone: () => void;
  /** 記録の画面（全画面）に置くとき。枠と見出しを付けず、保存ボタンを下に貼り付ける */
  page?: boolean;
}) {
  const sales = useSales();
  const today = sales?.today ?? "";
  const bulk = targets.length > 1;
  const initPeople = splitList(initial?.person);
  const initHanded = splitList(initial?.handed);
  const [date, setDate] = useState(initial?.date ?? today);
  const [time, setTime] = useState(initial?.time ?? (initial ? "" : nowTime()));
  const [persons, setPersons] = useState<string[]>(initPeople.filter((p) => people.includes(p)));
  const [personText, setPersonText] = useState(joinList(initPeople.filter((p) => !people.includes(p))));
  const [absent, setAbsent] = useState(!!initial?.absent);
  const [handed, setHanded] = useState<string[]>(initHanded.filter((h) => HANDED_PRESETS.includes(h)));
  const [handedText, setHandedText] = useState(joinList(initHanded.filter((h) => !HANDED_PRESETS.includes(h))));
  const [note, setNote] = useState(initial?.note ?? "");
  const [followup, setFollowup] = useState(initial?.followup ?? "");
  const [deleting, setDeleting] = useState(false);
  const [by, setBy] = useState(initial?.by ?? sales?.by ?? "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!sales) return null;
  const toggle = (list: string[], v: string, on: boolean) => (on ? [...list.filter((x) => x !== v), v] : list.filter((x) => x !== v));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!by.trim()) {
      setErr("記録した人の名前を入れてください（この端末で覚えます）");
      return;
    }
    setSaving(true);
    setErr(null);
    const base = {
      date,
      time,
      // 方法は訪問だけ（2026-12-05、ユーザーの指示）。前に付けた訪問以外の記録は、直しても方法を変えない
      kind: initial?.kind ?? ("visit" as SalesKind),
      person: joinList([...persons, ...splitList(personText)]),
      absent,
      handed: joinList([...HANDED_PRESETS.filter((h) => handed.includes(h)), ...splitList(handedText)]),
      note,
      followup,
      // 次の予定は入力欄を外した。前の記録に入っていれば消さずに残す
      next: initial?.next ?? "",
      by: by.trim(),
    };
    try {
      sales.setBy(by.trim());
      if (initial) {
        await sales.update(initial.id, { ...base, nos: initial.nos, officeName: initial.officeName } as SalesInput);
      } else {
        await sales.add(targets.map((t) => ({ ...base, nos: t.nos, officeName: t.name }) as SalesInput));
      }
      sales.notify(initial ? "記録を直しました" : absent ? "記録しました（不在）" : "記録しました");
      onDone();
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
    } finally {
      setSaving(false);
    }
  };

  /** 間違えて付けた記録・試しに付けた記録を消す（ほかの人の画面からも消える） */
  const remove = async () => {
    if (!initial) return;
    if (!window.confirm(`${fmtDay(initial.date, today)}の${initial.officeName}の記録を消します。よろしいですか？\n（ほかの人の画面からも消えます。元に戻せません）`)) return;
    setDeleting(true);
    setErr(null);
    try {
      await sales.remove(initial.id);
      sales.notify("記録を消しました");
      onDone();
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
      setDeleting(false);
    }
  };

  const label = "text-xs font-bold text-muted";

  return (
    <form
      onSubmit={submit}
      className={page ? "grid gap-5 text-[14px]" : "grid gap-3 rounded-xl border border-accent/25 bg-accent/[0.05] p-3 text-[13px]"}
    >
      {!page && (
        <p className="text-xs font-bold">
          {initial ? "記録を直す" : bulk ? `${targets.length}か所にまとめて記録` : "記録を付ける"}
          {bulk && <span className="font-normal text-muted">（同じ内容を1か所ずつ記録します）</span>}
        </p>
      )}

      <div className="grid gap-1.5">
        <span className={label}>いつ</span>
        <div className="flex flex-wrap items-center gap-1.5">
          <input type="date" required value={date} max={addDays(today, 1)} onChange={(e) => setDate(e.target.value)} className={`${FIELD} w-44`} aria-label="日付" />
          <input type="time" value={time} onChange={(e) => setTime(e.target.value)} className={`${FIELD} w-32`} aria-label="時刻" />
          {(date !== today || !time) && (
            <button type="button" className="chip" onClick={() => { setDate(today); setTime(nowTime()); }}>
              今
            </button>
          )}
        </div>
      </div>

      <div className="grid gap-1.5">
        <span className={label}>記録した人</span>
        <div className="flex flex-wrap items-center gap-1.5">
          {sales.byNames.slice(0, 6).map((n) => (
            <button key={n} type="button" className={`chip ${by === n ? "chip-on" : ""}`} onClick={() => setBy(n)}>
              {n}
            </button>
          ))}
          <input value={by} onChange={(e) => setBy(e.target.value)} maxLength={40} required placeholder="自分の名前" className={`${FIELD} w-40`} />
        </div>
      </div>

      <div className="grid gap-1.5">
        <span className={label}>挨拶した担当者</span>
        {people.length > 0 && (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-1.5">
            {people.slice(0, 12).map((p) => (
              <Check key={p} checked={persons.includes(p)} onChange={(on) => setPersons((l) => toggle(l, p, on))}>
                {p}
              </Check>
            ))}
          </div>
        )}
        <input
          value={personText}
          onChange={(e) => setPersonText(e.target.value)}
          maxLength={100}
          placeholder={people.length ? "ほかの担当者（名前。複数なら「、」で区切る）" : "ケアマネ・相談員の名前（複数なら「、」で区切る）"}
          className={INPUT}
        />
      </div>

      <div className="grid gap-1.5">
        <span className={label}>渡した物</span>
        <div className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-1.5">
          {HANDED_PRESETS.map((h) => (
            <Check key={h} checked={handed.includes(h)} onChange={(on) => setHanded((l) => toggle(l, h, on))}>
              {h}
            </Check>
          ))}
        </div>
        <input value={handedText} onChange={(e) => setHandedText(e.target.value)} maxLength={200} placeholder="その他（チラシ・料金表など）" className={INPUT} />
      </div>

      <Check checked={absent} onChange={setAbsent}>
        不在のため担当者に会えなかった
      </Check>

      <div className="grid gap-1.5">
        <span className={label}>記録（反応・聞いた話・伝えたこと）</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={2000}
          rows={page ? 6 : 4}
          placeholder={"例：空き状況の案内を渡し、火・木の午前に身体介護で入れると伝えた。\n週2回の生活援助で入れる事業所を探している方がいるとのこと。来週、電話で連絡をもらえる。\n担当の方は午前中なら事務所にいることが多い。"}
          className={`${INPUT} resize-y`}
        />
      </div>

      <div className="grid gap-1.5">
        <span className={label}>所感・次回への申し送り</span>
        <textarea
          value={followup}
          onChange={(e) => setFollowup(e.target.value)}
          maxLength={1000}
          rows={3}
          placeholder="例：来月の空き状況を持って再訪。午前中なら担当の方がいることが多い"
          className={`${INPUT} resize-y`}
        />
        <span className="text-[11px] text-muted">営業訪問報告書（PDF）の「4. 所感・次回への申し送り」に載ります。</span>
      </div>

      {initial && (
        <button
          type="button"
          onClick={remove}
          disabled={deleting || saving}
          className="justify-self-start rounded-xl border border-[#f43f5e]/40 bg-[#f43f5e]/10 px-3.5 py-2 text-[13px] font-bold text-[#fda4af] transition-colors hover:bg-[#f43f5e]/20 disabled:opacity-50"
        >
          {deleting ? "消しています…" : "この記録を消す"}
        </button>
      )}

      {err && <p role="alert" className="rounded-lg bg-[#f43f5e]/15 px-2.5 py-1.5 text-xs font-bold">{err}</p>}
      <div
        className={
          page
            ? "sticky bottom-0 -mx-4 grid grid-cols-[1fr_auto] gap-2 border-t border-white/10 bg-[#071015]/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md"
            : "flex flex-wrap gap-1.5"
        }
      >
        <button type="submit" disabled={saving} className={`${ACT} ${ACT_MAIN} ${page ? "justify-center py-3 text-center text-base" : "px-5 py-2"} disabled:opacity-50`}>
          {saving ? "保存しています…" : "保存"}
        </button>
        <button type="button" onClick={onDone} className={`${ACT} ${page ? "px-5 py-3 text-base" : "py-2"}`}>
          やめる
        </button>
      </div>
    </form>
  );
}

export function StatusBadge({ status, className = "" }: { status: SalesStatus; className?: string }) {
  const s = STATUS_INFO[status];
  return (
    <span
      className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 text-[11px] font-bold leading-relaxed ${className}`}
      style={{ background: `${s.color}2e`, boxShadow: `inset 0 0 0 1px ${s.color}80`, color: `color-mix(in oklab, ${s.color} 60%, white)` }}
    >
      <span className="h-1.5 w-1.5 rounded-full" style={{ background: s.color }} />
      {s.label}
    </span>
  );
}

/** 一行の要約：「最後に行った日 11/20（14日前）・3回」 */
export function SalesLine({ s, today }: { s: OfficeSales | undefined; today: string }) {
  if (!s) return <span>まだ記録がありません</span>;
  return (
    <span className="flex flex-wrap gap-x-2.5 gap-y-0.5">
      {s.lastContact && (
        <span>
          最後に行った日 <b className="text-ink">{fmtDay(s.lastContact, today)}</b>（{relDay(s.lastContact, today)}）
        </span>
      )}
      <span>{s.records.length}回</span>
      {!s.lastMet && s.lastContact && <span className="font-bold text-[#facc15]">まだ会えていない</span>}
    </span>
  );
}

/** これまでに挨拶した担当者（多い順） */
export function peopleOf(s: OfficeSales | undefined): string[] {
  const count = new Map<string, number>();
  for (const r of s?.records ?? []) for (const p of splitList(r.person)) count.set(p, (count.get(p) ?? 0) + 1);
  return [...count.entries()].sort((a, b) => b[1] - a[1]).map(([p]) => p);
}

export function RecordItem({ r, today, people }: { r: SalesRecord; today: string; people: string[] }) {
  const sales = useSales();
  const [busy, setBusy] = useState(false);
  const kind = SALES_KINDS.find((k) => k.id === r.kind);
  const del = async () => {
    if (!sales || !window.confirm(`${fmtDay(r.date, today)}の記録を消します。よろしいですか？（ほかの人の画面からも消えます）`)) return;
    setBusy(true);
    try {
      await sales.remove(r.id);
      sales.notify("記録を消しました");
    } catch (e) {
      window.alert(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };
  return (
    <li className="grid gap-0.5 border-l-2 py-1 pl-2.5 text-[13px]" style={{ borderColor: kind?.color ?? "#94a3b8" }}>
      <div className="flex flex-wrap items-baseline gap-x-2">
        <b className="tabular-nums">
          {fmtDay(r.date, today)}
          {r.time && <span className="ml-1 font-normal text-muted">{r.time}</span>}
        </b>
        {r.kind !== "visit" && <span className="text-xs font-bold" style={{ color: kind?.color }}>{kind?.label}</span>}
        {r.absent && <span className="rounded bg-white/10 px-1 text-[11px] font-bold text-muted">不在</span>}
        <span className="ml-auto text-[11px] text-muted">{r.by}</span>
      </div>
      {r.person && (
        <p className="text-xs">
          <span className="text-muted">{r.kind === "referral" ? "紹介者" : r.absent ? "会えなかった担当者" : "担当者"}：</span>
          {r.person}
        </p>
      )}
      {r.handed && (
        <div className="flex flex-wrap items-center gap-1 text-xs">
          <span className="text-muted">{r.kind === "visit" ? "渡した物" : "送った物"}：</span>
          {splitList(r.handed).map((h) => (
            <span key={h} className="rounded-md bg-accent/[0.12] px-1.5 text-[11px] font-bold">
              ✓ {h}
            </span>
          ))}
        </div>
      )}
      {r.note && <p className="whitespace-pre-wrap break-words text-xs">{r.note}</p>}
      {r.followup && (
        <p className="whitespace-pre-wrap break-words text-xs">
          <span className="text-muted">申し送り：</span>
          {r.followup}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
        <button type="button" onClick={() => sales?.openRecord({ targets: [{ name: r.officeName, nos: r.nos }], initial: r, people })} className="underline underline-offset-2">
          直す
        </button>
        <button type="button" onClick={del} disabled={busy} className="underline underline-offset-2">
          消す
        </button>
        <span className="ml-auto">
          <VisitPdfLinks r={r} />
        </span>
      </div>
    </li>
  );
}

/** 事業所の詳細に出す「営業の記録」 */
export function SalesLog({ officeId, target }: { officeId: string; target: SalesTarget }) {
  const sales = useSales();
  const [all, setAll] = useState(false);
  const s = sales?.byOffice.get(officeId);
  const people = useMemo(() => peopleOf(s), [s]);
  if (!sales) return null;
  const status = statusOf(s);
  const list = s?.records ?? [];
  const shown = all ? list : list.slice(0, 3);
  return (
    <div className="grid gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs font-bold">営業の記録</p>
        <StatusBadge status={status} />
        <button
          type="button"
          onClick={() => sales.openRecord({ targets: [target], people })}
          className={`${ACT} ${ACT_MAIN} ml-auto py-1 text-xs`}
        >
          ＋ 記録を付ける
        </button>
      </div>
      {sales.error && !sales.records && <p className="text-xs text-[#fb7185]">記録を読み込めませんでした：{sales.error}</p>}
      {list.length > 0 && (
        <p className="text-xs text-muted">
          <SalesLine s={s} today={sales.today} />
        </p>
      )}
      {list.length > 0 && (
        <ol className="grid gap-1.5">
          {shown.map((r) => (
            <RecordItem key={r.id} r={r} today={sales.today} people={people} />
          ))}
        </ol>
      )}
      {list.length > 3 && (
        <button type="button" onClick={() => setAll((v) => !v)} className="text-left text-xs text-accent underline underline-offset-2">
          {all ? "新しい3件だけにする" : `ほかの記録も見る（全${list.length}件）`}
        </button>
      )}
    </div>
  );
}
