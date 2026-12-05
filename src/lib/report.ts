/**
 * 営業活動報告書（PDF）に載せる中身を、記録と事業所データから組み立てる。
 * PDF の描画は src/lib/server/report-pdf.ts（サーバーだけで動く）。
 */

import { CATEGORIES, type CategoryId } from "./offices";
import { indexOffices, matchOffice, monthSummary, splitList, type MonthSummary, type OfficeLike, type SalesRecord } from "./sales";

export type ReportRow = {
  date: string;
  time?: string;
  officeName: string;
  /** 事業所の種類（居宅介護支援・相談支援など）。今のデータに見つからなければ無し */
  category?: string;
  person?: string;
  handed: string[];
  absent: boolean;
  note?: string;
  by?: string;
};

export type ReportData = {
  /** "2026-12" */
  month: string;
  /** 記録した人で絞ったとき */
  by?: string;
  company: string;
  /** 作成日 "2026-12-05" */
  created: string;
  rows: ReportRow[];
  summary: MonthSummary;
  /** 訪問先の種類ごとの件数（多い順） */
  byCategory: [string, number][];
};

type ReportOffice = OfficeLike & { categories: CategoryId[] };

const catName = (o: ReportOffice | null): string | undefined => {
  if (!o) return undefined;
  // 営業先として見るので、居宅介護支援・相談支援を先に
  const id = (["cm", "cs"] as CategoryId[]).find((c) => o.categories.includes(c)) ?? o.categories[0];
  return CATEGORIES.find((c) => c.id === id)?.name;
};

/** 古い順（報告書は日付の順に読む） */
function oldestFirst(a: SalesRecord, b: SalesRecord): number {
  if (a.date !== b.date) return a.date.localeCompare(b.date);
  if ((a.time ?? "") !== (b.time ?? "")) return (a.time ?? "").localeCompare(b.time ?? "");
  return a.createdAt.localeCompare(b.createdAt);
}

export function buildReport(
  records: SalesRecord[],
  offices: ReportOffice[],
  opts: { month: string; by?: string; company: string; today: string },
): ReportData {
  const index = indexOffices(offices);
  const list = records.filter((r) => r.date.startsWith(opts.month) && (!opts.by || r.by === opts.by)).sort(oldestFirst);
  const cats = new Map<string, number>();
  const rows: ReportRow[] = list.map((r) => {
    const category = catName(matchOffice(r, index));
    cats.set(category ?? "その他", (cats.get(category ?? "その他") ?? 0) + 1);
    return {
      date: r.date,
      time: r.time,
      officeName: r.officeName,
      category,
      person: r.person,
      handed: splitList(r.handed),
      absent: !!r.absent,
      note: r.note,
      by: r.by,
    };
  });
  return {
    month: opts.month,
    by: opts.by || undefined,
    company: opts.company,
    created: opts.today,
    rows,
    summary: monthSummary(list),
    byCategory: [...cats.entries()].sort((a, b) => b[1] - a[1]),
  };
}

/** 報告書のファイル名（例：営業活動報告書_2026年12月_小川.pdf） */
export function reportFileName(month: string, by?: string): string {
  const [y, m] = month.split("-").map(Number);
  const safe = (by ?? "").replace(/[\\/:*?"<>|\s]/g, "");
  return `営業活動報告書_${y}年${m}月${safe ? `_${safe}` : ""}.pdf`;
}
