/**
 * 営業の記録（ケアマネ・相談員への営業）
 *
 * 記録は営業担当の全員で共有する（サーバーの保存先は src/lib/server/store.ts）。
 * ここは画面とサーバーの両方で使う、保存先に依らない部分：
 *  - 記録の形と、受け取った値の確かめ（sanitizeInput）
 *  - 記録 → 事業所の結び付け（matchOffice）
 *  - 事業所ごとのまとめ（最後の連絡・次の予定・紹介の数）と状態（地図の色）
 *  - CSV（Excel で開ける形）
 *
 * 事業所との結び付け：offices.json の id（o0, o1 …）はデータを取り直すたびに付け直されるので使わない。
 * 記録したときの事業所番号（nos）と事業所名を持ち、事業所番号で引き直す。
 * 同じ番号が別々の事業所（同じ名前で介護と障害が別の場所に載っているなど）に付いていることがあるので、
 * 番号が重なる候補が複数あれば、番号の組・名前がいちばん合うものを選ぶ。
 */

import { digitsOnly } from "./offices";

export type SalesKind = "visit" | "tel" | "fax" | "mail" | "referral" | "other";

export const SALES_KINDS: { id: SalesKind; label: string; color: string }[] = [
  { id: "visit", label: "訪問", color: "#2ef2d0" },
  { id: "tel", label: "電話", color: "#60a5fa" },
  { id: "fax", label: "FAX", color: "#a78bfa" },
  { id: "mail", label: "メール", color: "#f0abfc" },
  { id: "referral", label: "紹介を受けた", color: "#fbbf24" },
  { id: "other", label: "その他", color: "#94a3b8" },
];

export function kindLabel(k: SalesKind): string {
  return SALES_KINDS.find((x) => x.id === k)?.label ?? "その他";
}

/**
 * 「渡した物・送った物」の候補（チェックを付けるだけで入る。ほかは自由に書ける）
 * 2026-12-05、ユーザーの指定「名刺、パンフレット、空き状況の案内」（菓子折りは同日に外した。前の記録に入っている分は「その他」として残る）
 */
export const HANDED_PRESETS = ["名刺", "パンフレット", "空き状況の案内"];

/** 読点・カンマ区切りの文字 ⇔ 一覧（渡した物・担当者） */
export function splitList(s: string | undefined): string[] {
  return [...new Set((s ?? "").split(/[、,，]/).map((x) => x.trim()).filter(Boolean))];
}
export function joinList(list: string[]): string {
  return [...new Set(list.map((x) => x.trim()).filter(Boolean))].join("、");
}

export type SalesRecord = {
  id: string;
  /** 記録したときの事業所番号（全部） */
  nos: string[];
  /** 記録したときの事業所名（公表データから外れても読めるように） */
  officeName: string;
  /** 連絡した日 YYYY-MM-DD */
  date: string;
  /** 時刻 HH:MM（任意。ケアマネが事務所にいる時間帯を掴むため） */
  time?: string;
  kind: SalesKind;
  /** 挨拶した担当者（ケアマネ・相談員の名前。複数なら読点区切り） */
  person?: string;
  /** 担当者に会えなかった（不在で、物だけ置いてきた など） */
  absent?: boolean;
  /** 渡した物・送った物（読点区切り） */
  handed?: string;
  /** 反応・メモ */
  note?: string;
  /** 所感・次回への申し送り（営業訪問報告書の「4.」に載る） */
  followup?: string;
  /** 次に行く・連絡する予定日 YYYY-MM-DD */
  next?: string;
  /** 記録した人（アカウントは無いので、端末で選んだ名前） */
  by?: string;
  createdAt: string;
  updatedAt: string;
};

/** 画面から送る中身（id と日時はサーバーが付ける） */
export type SalesInput = Omit<SalesRecord, "id" | "createdAt" | "updatedAt">;

export const LIMITS = { name: 200, person: 100, handed: 200, note: 2000, followup: 1000, by: 40, nos: 10 } as const;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isDate(s: unknown): s is string {
  if (typeof s !== "string" || !DATE_RE.test(s)) return false;
  const [y, m, d] = s.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d;
}

function text(v: unknown, max: number): string | undefined {
  if (typeof v !== "string") return undefined;
  // 制御文字（改行・タブ以外）を落とし、前後の空白を取る
  const s = v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim();
  return s ? s.slice(0, max) : undefined;
}

/**
 * 受け取った値を確かめて、保存してよい形にする。だめなら理由（日本語）を返す。
 * サーバーは画面から来た値を信用せず、必ずこれを通す。
 */
export function sanitizeInput(body: unknown): { ok: true; value: SalesInput } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "中身がありません" };
  const b = body as Record<string, unknown>;
  const nos = Array.isArray(b.nos)
    ? [...new Set(b.nos.map((n) => (typeof n === "string" ? digitsOnly(n) : "")).filter((n) => n.length >= 6 && n.length <= 12))].slice(0, LIMITS.nos)
    : [];
  if (!nos.length) return { ok: false, error: "事業所番号がありません" };
  const officeName = text(b.officeName, LIMITS.name);
  if (!officeName) return { ok: false, error: "事業所名がありません" };
  if (!isDate(b.date)) return { ok: false, error: "日付の形が正しくありません" };
  const kind = SALES_KINDS.some((k) => k.id === b.kind) ? (b.kind as SalesKind) : null;
  if (!kind) return { ok: false, error: "方法が正しくありません" };
  if (b.next != null && b.next !== "" && !isDate(b.next)) return { ok: false, error: "次の予定日の形が正しくありません" };
  if (b.time != null && b.time !== "" && !(typeof b.time === "string" && TIME_RE.test(b.time))) return { ok: false, error: "時刻の形が正しくありません" };
  const value: SalesInput = { nos, officeName, date: b.date, kind };
  if (typeof b.time === "string" && b.time) value.time = b.time;
  if (b.absent === true) value.absent = true;
  const person = text(b.person, LIMITS.person);
  const handed = text(b.handed, LIMITS.handed);
  const note = text(b.note, LIMITS.note);
  const followup = text(b.followup, LIMITS.followup);
  const by = text(b.by, LIMITS.by);
  if (person) value.person = person;
  if (handed) value.handed = handed;
  if (note) value.note = note;
  if (followup) value.followup = followup;
  if (typeof b.next === "string" && b.next) value.next = b.next;
  if (by) value.by = by;
  return { ok: true, value };
}

// ---------- 事業所との結び付け ----------

/** 結び付けに要る事業所の形（Office の一部） */
export type OfficeLike = { id: string; name: string; numbers: string[] };

export type OfficeIndex<T extends OfficeLike> = Map<string, T[]>;

export function indexOffices<T extends OfficeLike>(offices: T[]): OfficeIndex<T> {
  const m: OfficeIndex<T> = new Map();
  for (const o of offices) {
    for (const n of o.numbers) {
      const k = digitsOnly(n);
      const list = m.get(k) ?? [];
      list.push(o);
      m.set(k, list);
    }
  }
  return m;
}

/** 事業所の番号（数字だけ・重なり無し） */
export function officeNos(o: { numbers: string[] }): string[] {
  return [...new Set(o.numbers.map(digitsOnly).filter(Boolean))];
}

const normName = (s: string) => s.replace(/[\s　]/g, "");

/** 記録がどの事業所のものか。今のデータに見つからなければ null */
export function matchOffice<T extends OfficeLike>(r: Pick<SalesRecord, "nos" | "officeName">, index: OfficeIndex<T>): T | null {
  const cands = new Set<T>();
  for (const n of r.nos) for (const o of index.get(n) ?? []) cands.add(o);
  if (cands.size <= 1) return [...cands][0] ?? null;
  const mine = new Set(r.nos);
  const name = normName(r.officeName);
  let best: T | null = null;
  let bestScore = -1;
  for (const o of cands) {
    const nos = officeNos(o);
    const overlap = nos.filter((n) => mine.has(n)).length;
    const same = overlap === nos.length && overlap === mine.size;
    const score = (same ? 100 : 0) + (normName(o.name) === name ? 10 : 0) + overlap;
    if (score > bestScore) {
      best = o;
      bestScore = score;
    }
  }
  return best;
}

// ---------- 事業所ごとのまとめ ----------

export type OfficeSales = {
  records: SalesRecord[];
  /** 最後に連絡した日（紹介を受けた記録は数えない） */
  lastContact?: string;
  lastKind?: SalesKind;
  /** 最後に訪問した日 */
  lastVisit?: string;
  /** 最後に担当者に会えた日（不在だった記録・紹介を受けた記録は数えない） */
  lastMet?: string;
  /** 次の予定日（いちばん新しい記録に書かれたもの） */
  next?: string;
  /** 紹介を受けた回数 */
  referrals: number;
};

/** 新しい順（日付 → 書いた時刻） */
export function newestFirst(a: SalesRecord, b: SalesRecord): number {
  if (a.date !== b.date) return b.date.localeCompare(a.date);
  if ((a.time ?? "") !== (b.time ?? "")) return (b.time ?? "").localeCompare(a.time ?? "");
  return b.createdAt.localeCompare(a.createdAt);
}

/** 記録を事業所ごとにまとめる。今のデータに見つからない記録は orphans に入れる */
export function summarize<T extends OfficeLike>(
  records: SalesRecord[],
  offices: T[],
): { byOffice: Map<string, OfficeSales>; orphans: SalesRecord[] } {
  const index = indexOffices(offices);
  const groups = new Map<string, SalesRecord[]>();
  const orphans: SalesRecord[] = [];
  for (const r of records) {
    const o = matchOffice(r, index);
    if (!o) {
      orphans.push(r);
      continue;
    }
    const list = groups.get(o.id) ?? [];
    list.push(r);
    groups.set(o.id, list);
  }
  const byOffice = new Map<string, OfficeSales>();
  for (const [id, list] of groups) {
    list.sort(newestFirst);
    const contact = list.find((r) => r.kind !== "referral");
    const s: OfficeSales = {
      records: list,
      lastContact: contact?.date,
      lastKind: contact?.kind,
      lastVisit: list.find((r) => r.kind === "visit")?.date,
      lastMet: list.find((r) => r.kind !== "referral" && !r.absent)?.date,
      next: list[0].next,
      referrals: list.filter((r) => r.kind === "referral").length,
    };
    byOffice.set(id, s);
  }
  orphans.sort(newestFirst);
  return { byOffice, orphans };
}

// ---------- 日付 ----------

/** 端末の時刻での今日（YYYY-MM-DD）。日本で使う前提なので日本時間に寄せる */
export function todayIso(now = new Date()): string {
  const jst = new Date(now.getTime() + 9 * 3600_000);
  return jst.toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** a から b まで何日か（b が後なら正） */
export function daysBetween(a: string, b: string): number {
  const t = (s: string) => {
    const [y, m, d] = s.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((t(b) - t(a)) / 86400_000);
}

/** 画面に出す日付（例：12/4（木）。年が違えば 2025/12/4） */
export function fmtDay(iso: string, today?: string): string {
  if (!isDate(iso)) return iso;
  const [y, m, d] = iso.split("-").map(Number);
  const w = "日月火水木金土"[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const sameYear = today ? today.slice(0, 4) === iso.slice(0, 4) : true;
  return `${sameYear ? "" : `${y}/`}${m}/${d}（${w}）`;
}

/** 「今日」「3日前」「12日後」 */
export function relDay(iso: string, today: string): string {
  const n = daysBetween(today, iso);
  if (n === 0) return "今日";
  if (n === -1) return "昨日";
  if (n === 1) return "明日";
  return n < 0 ? `${-n}日前` : `${n}日後`;
}

// ---------- 状態（地図の色・一覧の札） ----------

/**
 * 営業に行ったか・まだか（予定日・しばらく連絡なし は使わない。2026-12-05、ユーザーの指示）
 *  - met    … 営業を行った：担当者に一度でも会えた（緑。2026-12-05 に「挨拶できた」から改名）
 *  - absent … 行ったが、どの回も不在だった（黄）。あとで会えたら met になる
 *  - never  … まだ行っていない（灰）
 */
export type SalesStatus = "met" | "absent" | "never";

export const STATUS_INFO: Record<SalesStatus, { label: string; color: string }> = {
  met: { label: "営業を行った", color: "#22c55e" },
  absent: { label: "行ったが不在", color: "#facc15" },
  never: { label: "まだ行っていない", color: "#94a3b8" },
};

export function statusOf(s: OfficeSales | undefined): SalesStatus {
  if (s?.lastMet) return "met";
  return s?.lastContact ? "absent" : "never";
}

// ---------- 月ごとの記録 ----------

/** "2026-12" を n か月ずらす */
export function shiftMonth(ym: string, n: number): string {
  const [y, m] = ym.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}

/** "2026-12" → "2026年12月" */
export function fmtMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${y}年${m}月`;
}

export type MonthSummary = {
  /** 記録の数 */
  count: number;
  /** 回った事業所の数（事業所番号の先頭で数える） */
  offices: number;
  /** 担当者に会えた記録の数 */
  met: number;
  /** 不在だった記録の数 */
  absent: number;
  /** 渡した物ごとの数（多い順） */
  handed: [string, number][];
  /** 記録した人ごとの数（多い順） */
  by: [string, number][];
};

const countDesc = (m: Map<string, number>): [string, number][] => [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "ja"));

export function monthSummary(records: SalesRecord[]): MonthSummary {
  const handed = new Map<string, number>();
  const by = new Map<string, number>();
  const offices = new Set<string>();
  let met = 0;
  let absent = 0;
  for (const r of records) {
    offices.add(r.nos[0] ?? r.officeName);
    if (r.absent) absent++;
    else if (r.kind !== "referral") met++;
    for (const h of splitList(r.handed)) handed.set(h, (handed.get(h) ?? 0) + 1);
    if (r.by) by.set(r.by, (by.get(r.by) ?? 0) + 1);
  }
  return { count: records.length, offices: offices.size, met, absent, handed: countDesc(handed), by: countDesc(by) };
}

// ---------- CSV ----------

/** 保存した時刻（UTC の ISO）を日本時間の「2026-12-04 15:30」に */
export function jstStamp(iso: string): string {
  const t = new Date(iso).getTime();
  return Number.isNaN(t) ? "" : new Date(t + 9 * 3600_000).toISOString().slice(0, 16).replace("T", " ");
}

function csvCell(v: string): string {
  // 数式として読まれないように、先頭が = + - @ のものは ' を付ける（Excel の CSV インジェクション対策）
  const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** 記録を CSV に（Excel で文字化けしないよう、先頭に BOM を付けるのは呼ぶ側） */
export function toCsv(records: SalesRecord[], extra?: (r: SalesRecord) => { address?: string; tel?: string }): string {
  const head = ["日付", "時刻", "方法", "事業所名", "事業所番号", "住所", "電話", "担当者", "不在", "渡した物", "メモ", "所感・次回への申し送り", "次の予定日", "記録した人", "記録日時"];
  const lines = [head.join(",")];
  for (const r of [...records].sort(newestFirst)) {
    const x = extra?.(r) ?? {};
    lines.push(
      [
        r.date,
        r.time ?? "",
        kindLabel(r.kind),
        r.officeName,
        r.nos.join(" "),
        x.address ?? "",
        x.tel ?? "",
        r.person ?? "",
        r.absent ? "不在" : "",
        r.handed ?? "",
        r.note ?? "",
        r.followup ?? "",
        r.next ?? "",
        r.by ?? "",
        jstStamp(r.createdAt),
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return lines.join("\r\n");
}
