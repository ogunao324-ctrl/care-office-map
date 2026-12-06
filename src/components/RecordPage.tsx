"use client";

/**
 * 記録の画面（全画面）。「＋ 記録」「直す」を押すと開く。
 * 一覧の中に入力欄を開くと狭くて見にくい・書きにくいので、記録だけの画面にする（2026-12-05、ユーザーの指示）。
 *
 * 開くときに履歴を1つ積むので、端末の「戻る」（iPad のスワイプ・Android の戻る）でも閉じられる。
 * 閉じても後ろの画面（営業マップの一覧・地図・スクロールの位置）はそのまま残る。
 */

import { useEffect } from "react";
import { digitsOnly, formatDistance } from "@/lib/offices";
import { fmtDay, officeNos, splitList, statusOf, type OfficeSales } from "@/lib/sales";
import type { Row } from "./OfficeList";
import { SalesForm, SalesLine, StatusBadge } from "./SalesLog";
import { ACT, NavLink } from "./ui";
import type { RecordRequest } from "./useSales";

export function RecordPage({
  req,
  rows,
  byOffice,
  today,
  onClose,
}: {
  req: RecordRequest;
  rows: Row[];
  byOffice: Map<string, OfficeSales>;
  today: string;
  onClose: () => void;
}) {
  const t = req.targets[0];
  const office = t ? rows.find((o) => officeNos(o).some((n) => t.nos.includes(n))) : undefined;
  const s = office ? byOffice.get(office.id) : undefined;
  const past = (s?.records ?? []).filter((r) => r.id !== req.initial?.id).slice(0, 3);

  // 開いている間は後ろの画面を動かさない
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, []);

  return (
    <div className="fixed inset-0 z-[3100] overflow-y-auto overscroll-contain bg-[#071015]" role="dialog" aria-modal="true" aria-label="営業の記録">
      <div className="mx-auto grid min-h-full max-w-2xl content-start gap-4 px-4">
        <header className="sticky top-0 z-10 -mx-4 flex items-center gap-2 border-b border-white/10 bg-[#071015]/95 px-4 pb-2.5 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-md">
          <button type="button" onClick={onClose} className={`${ACT} py-2`} aria-label="戻る">
            ‹ 戻る
          </button>
          <p className="flex-1 text-center text-base font-bold">{req.initial ? "記録を直す" : "営業の記録を付ける"}</p>
          <span className="w-[4.5rem]" aria-hidden="true" />
        </header>

        <section className="card grid gap-1.5 px-4 py-3">
          <p className="break-words text-[18px] font-bold leading-snug">{t?.name}</p>
          {office && (
            <>
              <p className="break-words text-[13px] text-muted">
                {office.address}
                {office.distance != null && <span className="ml-1.5 tabular-nums">（自社から{formatDistance(office.distance)}）</span>}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <NavLink o={office} />
                {office.tel && (
                  <a href={`tel:${digitsOnly(office.tel)}`} className={ACT}>
                    電話 {office.tel}
                  </a>
                )}
              </div>
            </>
          )}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
            <StatusBadge status={statusOf(s)} />
            <SalesLine s={s} today={today} />
          </div>
          {past.length > 0 && (
            <ol className="mt-1 grid gap-1 border-t border-white/10 pt-2 text-xs">
              <li className="font-bold text-muted">これまでの記録</li>
              {past.map((r) => (
                <li key={r.id} className="grid gap-0.5">
                  <span>
                    <b className="tabular-nums">{fmtDay(r.date, today)}</b>
                    {r.absent && <span className="ml-1.5 rounded bg-[#facc15]/15 px-1 font-bold text-[#facc15]">不在</span>}
                    {r.person && <span className="ml-1.5">{r.person}</span>}
                    {r.handed && <span className="ml-1.5 text-muted">／{splitList(r.handed).join("・")}</span>}
                  </span>
                  {r.note && <span className="line-clamp-2 whitespace-pre-wrap break-words text-muted">{r.note}</span>}
                  {r.followup && (
                    <span className="line-clamp-2 whitespace-pre-wrap break-words">
                      <span className="font-bold text-accent">申し送り：</span>
                      {r.followup}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          )}
        </section>

        <SalesForm page targets={req.targets} initial={req.initial} people={req.people} onDone={onClose} />
      </div>
    </div>
  );
}
