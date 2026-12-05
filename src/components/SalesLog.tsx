"use client";

/**
 * 営業の記録の入力欄と、事業所ごとの記録の一覧
 *  - SalesForm … 記録を付ける・直す。何か所にもまとめて付ける（FAX を一斉に送ったときなど）
 *  - SalesLog  … 「さがす」の詳細・「営業」タブで、その事業所の記録を新しい順に出す
 *  - StatusBadge … 状態（予定日が来た・最近連絡した・しばらく連絡なし・まだ）の札
 */

import { useMemo, useState } from "react";
import {
  addDays,
  fmtDay,
  HANDED_PRESETS,
  joinList,
  kindLabel,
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
import { ACT, ACT_MAIN } from "./ui";
import { useSales } from "./useSales";

export type SalesTarget = { name: string; nos: string[] };

const FIELD = "field bg-transparent px-3 py-2 text-base outline-none placeholder:text-muted/60";
const INPUT = `${FIELD} w-full`;

/** チェックボックス（iPad で押しやすい大きさ） */
function Check({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label
      className={`flex min-h-10 cursor-pointer select-none items-center gap-2 rounded-xl border px-3 py-2 text-[13px] font-bold transition-colors ${
        checked ? "border-accent/60 bg-accent/[0.12] text-ink" : "border-white/12 bg-white/[0.03] text-ink/80"
      }`}
    >
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5 shrink-0 accent-[#2ef2d0]" />
      {children}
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
}: {
  targets: SalesTarget[];
  initial?: SalesRecord;
  /** この事業所でこれまでに挨拶した担当者（チェックするだけで入る） */
  people?: string[];
  onDone: () => void;
}) {
  const sales = useSales();
  const today = sales?.today ?? "";
  const bulk = targets.length > 1;
  const initPeople = splitList(initial?.person);
  const initHanded = splitList(initial?.handed);
  const [date, setDate] = useState(initial?.date ?? today);
  const [time, setTime] = useState(initial?.time ?? (initial ? "" : nowTime()));
  const [kind, setKind] = useState<SalesKind>(initial?.kind ?? (bulk ? "fax" : "visit"));
  const [persons, setPersons] = useState<string[]>(initPeople.filter((p) => people.includes(p)));
  const [personText, setPersonText] = useState(joinList(initPeople.filter((p) => !people.includes(p))));
  const [absent, setAbsent] = useState(!!initial?.absent);
  const [handed, setHanded] = useState<string[]>(initHanded.filter((h) => HANDED_PRESETS.includes(h)));
  const [handedText, setHandedText] = useState(joinList(initHanded.filter((h) => !HANDED_PRESETS.includes(h))));
  const [note, setNote] = useState(initial?.note ?? "");
  const [next, setNext] = useState(initial?.next ?? "");
  const [by, setBy] = useState(initial?.by ?? sales?.by ?? "");
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  if (!sales) return null;
  const toggle = (list: string[], v: string, on: boolean) => (on ? [...list.filter((x) => x !== v), v] : list.filter((x) => x !== v));
  const visit = kind === "visit";
  const referral = kind === "referral";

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
      kind,
      person: joinList([...persons, ...splitList(personText)]),
      absent: visit && absent,
      handed: referral ? "" : joinList([...HANDED_PRESETS.filter((h) => handed.includes(h)), ...splitList(handedText)]),
      note,
      next,
      by: by.trim(),
    };
    try {
      sales.setBy(by.trim());
      if (initial) {
        await sales.update(initial.id, { ...base, nos: initial.nos, officeName: initial.officeName } as SalesInput);
      } else {
        await sales.add(targets.map((t) => ({ ...base, nos: t.nos, officeName: t.name }) as SalesInput));
      }
      onDone();
    } catch (x) {
      setErr(x instanceof Error ? x.message : String(x));
    } finally {
      setSaving(false);
    }
  };

  const nextPresets = [
    { label: "1週間後", days: 7 },
    { label: "2週間後", days: 14 },
    { label: "1か月後", days: 30 },
  ];
  const label = "text-xs font-bold text-muted";

  return (
    <form onSubmit={submit} className="grid gap-3 rounded-xl border border-accent/25 bg-accent/[0.05] p-3 text-[13px]">
      <p className="text-xs font-bold">
        {initial ? "記録を直す" : bulk ? `${targets.length}か所にまとめて記録` : "記録を付ける"}
        {bulk && <span className="font-normal text-muted">（同じ内容を1か所ずつ記録します）</span>}
      </p>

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
        <span className={label}>方法</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="方法">
          {SALES_KINDS.map((k) => (
            <button key={k.id} type="button" aria-pressed={kind === k.id} onClick={() => setKind(k.id)} className={`chip ${kind === k.id ? "chip-on" : ""}`}>
              {k.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid gap-1.5">
        <span className={label}>{referral ? "紹介してくれた担当者" : visit ? "挨拶した担当者" : "話した担当者"}</span>
        {people.length > 0 && (
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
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
        {visit && (
          <Check checked={absent} onChange={setAbsent}>
            担当者に会えなかった（不在・物だけ置いてきた）
          </Check>
        )}
      </div>

      {!referral && (
        <div className="grid gap-1.5">
          <span className={label}>{visit ? "渡した物" : "送った物"}</span>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
            {HANDED_PRESETS.map((h) => (
              <Check key={h} checked={handed.includes(h)} onChange={(on) => setHanded((l) => toggle(l, h, on))}>
                {h}
              </Check>
            ))}
          </div>
          <input value={handedText} onChange={(e) => setHandedText(e.target.value)} maxLength={200} placeholder="その他（チラシ・料金表など）" className={INPUT} />
        </div>
      )}

      <div className="grid gap-1.5">
        <span className={label}>記録（反応・聞いた話）</span>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={2000}
          rows={4}
          placeholder={
            referral
              ? "どんな方の紹介か（利用者の氏名は書かず、要介護度・地域・時間帯など）"
              : "例：火曜午前の身体介護を探している。月末に空き状況をFAXしてほしいとのこと"
          }
          className={`${INPUT} resize-y`}
        />
      </div>

      <div className="grid gap-1.5">
        <span className={label}>次の予定</span>
        <div className="flex flex-wrap items-center gap-1.5">
          <input type="date" value={next} min={date} onChange={(e) => setNext(e.target.value)} className={`${FIELD} w-44`} aria-label="次の予定日" />
          {nextPresets.map((p) => (
            <button key={p.label} type="button" className={`chip ${next === addDays(date, p.days) ? "chip-on" : ""}`} onClick={() => setNext(addDays(date, p.days))}>
              {p.label}
            </button>
          ))}
          {next && (
            <button type="button" className="chip" onClick={() => setNext("")}>
              なし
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

      {err && <p role="alert" className="rounded-lg bg-[#f43f5e]/15 px-2.5 py-1.5 text-xs font-bold">{err}</p>}
      <div className="flex flex-wrap gap-1.5">
        <button type="submit" disabled={saving} className={`${ACT} ${ACT_MAIN} px-5 py-2 disabled:opacity-50`}>
          {saving ? "保存しています…" : "保存"}
        </button>
        <button type="button" onClick={onDone} className={`${ACT} py-2`}>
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

/** 一行の要約：「最後 11/20（訪問・14日前）／次 12/10」 */
export function SalesLine({ s, today }: { s: OfficeSales | undefined; today: string }) {
  if (!s) return <span>まだ記録がありません</span>;
  return (
    <span className="flex flex-wrap gap-x-2.5 gap-y-0.5">
      {s.lastContact && (
        <span>
          最後 <b className="text-ink">{fmtDay(s.lastContact, today)}</b>（{kindLabel(s.lastKind ?? "other")}・{relDay(s.lastContact, today)}）
        </span>
      )}
      {s.next && (
        <span className={s.next <= today ? "font-bold text-[#fb7185]" : ""}>
          次 <b className={s.next <= today ? "" : "text-ink"}>{fmtDay(s.next, today)}</b>（{relDay(s.next, today)}）
        </span>
      )}
      {s.referrals > 0 && <span className="font-bold text-[#fbbf24]">紹介 {s.referrals}件</span>}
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
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const kind = SALES_KINDS.find((k) => k.id === r.kind);
  if (editing) return <SalesForm targets={[{ name: r.officeName, nos: r.nos }]} initial={r} people={people} onDone={() => setEditing(false)} />;
  const del = async () => {
    if (!sales || !window.confirm(`${fmtDay(r.date, today)}の記録を消します。よろしいですか？（ほかの人の画面からも消えます）`)) return;
    setBusy(true);
    try {
      await sales.remove(r.id);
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
        <span className="text-xs font-bold" style={{ color: kind?.color }}>{kind?.label}</span>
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
      {r.next && <p className="text-xs text-muted">次の予定：{fmtDay(r.next, today)}</p>}
      <div className="flex gap-3 text-[11px] text-muted">
        <button type="button" onClick={() => setEditing(true)} className="underline underline-offset-2">
          直す
        </button>
        <button type="button" onClick={del} disabled={busy} className="underline underline-offset-2">
          消す
        </button>
      </div>
    </li>
  );
}

/** 事業所の詳細に出す「営業の記録」 */
export function SalesLog({ officeId, target, defaultOpen = false }: { officeId: string; target: SalesTarget; defaultOpen?: boolean }) {
  const sales = useSales();
  const [adding, setAdding] = useState(defaultOpen);
  const [all, setAll] = useState(false);
  const s = sales?.byOffice.get(officeId);
  const people = useMemo(() => peopleOf(s), [s]);
  if (!sales) return null;
  const status = statusOf(s, sales.today, sales.staleDays);
  const list = s?.records ?? [];
  const shown = all ? list : list.slice(0, 3);
  return (
    <div className="grid gap-2 rounded-xl border border-white/[0.08] bg-white/[0.03] p-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-xs font-bold">営業の記録</p>
        <StatusBadge status={status} />
        {!adding && (
          <button type="button" onClick={() => setAdding(true)} className={`${ACT} ${ACT_MAIN} ml-auto py-1 text-xs`}>
            ＋ 記録を付ける
          </button>
        )}
      </div>
      {sales.error && !sales.records && <p className="text-xs text-[#fb7185]">記録を読み込めませんでした：{sales.error}</p>}
      {list.length > 0 && (
        <p className="text-xs text-muted">
          <SalesLine s={s} today={sales.today} />
        </p>
      )}
      {adding && <SalesForm targets={[target]} people={people} onDone={() => setAdding(false)} />}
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
