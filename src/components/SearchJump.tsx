"use client";

/**
 * 「さがす」以外のタブで使う検索窓。事業所名・法人名・住所・電話番号で探し、
 * 選ぶと「さがす」に移ってその事業所の詳細を開く（距離の範囲は問わない）。
 */

import { useMemo, useState } from "react";
import { formatDistance } from "@/lib/offices";
import { isSearchTarget } from "@/lib/search-target";
import { searchKey } from "@/lib/search-text";
import type { Row } from "./OfficeList";
import { ServiceChip } from "./ui";

const MAX = 8;

export function SearchJump({ rows, onPick, autoFocus }: { rows: Row[]; onPick: (id: string) => void; autoFocus?: boolean }) {
  const [query, setQuery] = useState("");

  const hits = useMemo(() => {
    const q = searchKey(query.trim()).replace(/\s/g, "");
    if (!q) return { list: [] as Row[], total: 0 };
    // ケアマネ（居宅介護支援）・相談支援の事業所だけを、事業所名（と読み）で当てる（2026-12-08、ユーザーの指示）
    const all = rows.filter((o) => isSearchTarget(o) && o.key.replace(/\s/g, "").includes(q));
    all.sort((a, b) => (a.distance ?? 99) - (b.distance ?? 99));
    return { list: all.slice(0, MAX), total: all.length };
  }, [rows, query]);

  return (
    <div className="relative">
      <label className="field flex items-center gap-2 px-3">
        <svg viewBox="0 0 24 24" className="h-[18px] w-[18px] shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <path d="m20 20-3.5-3.5" />
        </svg>
        <input
          type="search"
          autoFocus={autoFocus}
          autoComplete="off"
          enterKeyHint="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="ケアマネ・相談支援の事業所名で探す"
          aria-label="事業所を検索"
          className="has-custom-clear min-w-0 flex-1 bg-transparent py-2.5 text-base outline-none placeholder:text-muted/70"
        />
        {query && (
          <button type="button" onClick={() => setQuery("")} className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-ink/8 text-sm text-muted hover:bg-ink/15" aria-label="検索語を消す">
            ×
          </button>
        )}
      </label>
      {query.trim() && (
        <div className="absolute inset-x-0 top-full z-[1100] mt-1 max-h-[60vh] overflow-y-auto rounded-2xl glass bg-[#0b141b]/95!">
          {hits.list.length === 0 ? (
            <p className="px-3 py-3 text-sm text-muted">見つかりませんでした。</p>
          ) : (
            <ul>
              {hits.list.map((o) => (
                <li key={o.id} className="border-b border-ink/[0.06] last:border-b-0">
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      onPick(o.id);
                    }}
                    className="grid w-full grid-cols-[1fr_auto] gap-x-2 gap-y-0.5 px-3 py-2 text-left transition-colors hover:bg-accent/[0.06]"
                  >
                    <span className="min-w-0 break-words text-[14px] font-bold leading-snug">{o.name}</span>
                    <span className="whitespace-nowrap text-xs tabular-nums text-muted">{o.self ? "自社" : formatDistance(o.distance)}</span>
                    <span className="col-span-2 flex flex-wrap items-center gap-1 text-xs text-muted">
                      {o.services.map((s) => (
                        <ServiceChip key={s} service={s} />
                      ))}
                      {o.corp && <span>{o.corp}</span>}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {hits.total > MAX && (
            <p className="border-t border-rule px-3 py-2 text-xs text-muted">ほか {hits.total - MAX} 件。言葉を足して絞り込んでください。</p>
          )}
        </div>
      )}
    </div>
  );
}
