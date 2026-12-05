/**
 * 営業の記録の保存先（サーバー側だけで使う）
 *
 * Vercel のサーバーは書いたファイルを残せないので、記録は外の保存先に置く。
 * - 本番：Redis（Vercel の Storage → Marketplace から足すと、接続先の環境変数が自動で入る）。2通りに対応する：
 *   - Upstash：REST API を fetch で直接呼ぶ。環境変数は KV_REST_API_URL / KV_REST_API_TOKEN か
 *     UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN
 *   - Redis 社の Redis（Redis Cloud）など、接続先が redis:// の URL 1つのもの：npm の redis でつなぐ。
 *     環境変数は KV_URL か REDIS_URL（2026-12-05、本番は Vercel の「Redis」を接頭辞 KV でつないだので KV_URL）
 * - 手元（Vercel の外）で接続先が無いとき：.data/sales.json に書く（動作確認用。.gitignore 済み）
 * - Vercel の上で接続先が無いとき：保存できない（StoreNotConfigured）。画面に設定の案内を出す
 *
 * 形：記録は1つのハッシュ（sales:records）に「id → JSON」で入れる。
 * 1件ずつ別の欄なので、2人が同時に別の記録を書いても消し合わない。
 * 書くたびに版の番号（sales:version）を1つ進める。画面は開いたときと画面に戻ったときに版の番号だけを確かめ、
 * 変わったときだけ記録を全部読み直す（Vercel・Upstash の使用量と通信量を抑えるため。2026-12-05、ユーザーの指示）。
 */

import { promises as fs } from "node:fs";
import path from "node:path";
import { createClient } from "redis";
import type { SalesRecord } from "@/lib/sales";

const RECORDS_KEY = "sales:records";
const VERSION_KEY = "sales:version";

export class StoreNotConfigured extends Error {
  constructor() {
    super("記録の保存先（Redis）が設定されていません");
  }
}

export type Redis = { kind: "rest"; url: string; token: string } | { kind: "tcp"; url: string };

/**
 * 環境変数から接続先を探す。決まった名前（KV_REST_API_URL・KV_URL・REDIS_URL など）を先に見て、
 * 無ければ名前の形と値で探す。Vercel でつなぐときに付けた接頭辞（Prefix）によって名前が変わるため
 * （2026-12-05、本番は「KV_…URL」という省略表示の名前で入り、KV_URL では見つからなかった）。
 */
export function redisFromEnv(env: Record<string, string | undefined> = process.env): Redis | null {
  const rest = (url?: string, token?: string): Redis | null =>
    url && token && /^https:\/\//.test(url) ? { kind: "rest", url: url.replace(/\/+$/, ""), token } : null;
  const known =
    rest(env.KV_REST_API_URL, env.KV_REST_API_TOKEN) ?? rest(env.UPSTASH_REDIS_REST_URL, env.UPSTASH_REDIS_REST_TOKEN);
  if (known) return known;
  for (const [k, v] of Object.entries(env)) {
    const m = /^(.*)REST_API_URL$/.exec(k);
    const hit = m ? rest(v, env[`${m[1]}REST_API_TOKEN`]) : null;
    if (hit) return hit;
  }
  const isTcp = (v?: string) => !!v && /^rediss?:\/\//.test(v);
  for (const k of ["KV_URL", "REDIS_URL", "KV_REDIS_URL"]) if (isTcp(env[k])) return { kind: "tcp", url: env[k] as string };
  // 名前に URL を含み、値が redis:// で始まるもの（KV_…URL・STORAGE_URL など）
  const entry = Object.entries(env)
    .filter(([k, v]) => /URL/.test(k) && isTcp(v))
    .sort(([a], [b]) => Number(!/^KV_|REDIS/.test(a)) - Number(!/^KV_|REDIS/.test(b)))[0];
  return entry ? { kind: "tcp", url: entry[1] as string } : null;
}

// redis:// の接続は、同じサーバーの続けての呼び出しで使い回す（毎回つなぎ直すと遅い）
type TcpClient = ReturnType<typeof createClient>;
let tcpClient: Promise<TcpClient> | null = null;

function tcpConnect(url: string): Promise<TcpClient> {
  if (!tcpClient) {
    const c = createClient({ url, RESP: 2, socket: { connectTimeout: 5000, reconnectStrategy: false } });
    c.on("error", () => {
      // 切れたら次の呼び出しでつなぎ直す（ここで投げるとサーバーごと落ちる）
      tcpClient = null;
    });
    tcpClient = c.connect().catch((e) => {
      tcpClient = null;
      throw e;
    }) as Promise<TcpClient>;
  }
  return tcpClient;
}

async function redis(r: Redis, commands: (string | number)[][]): Promise<unknown[]> {
  if (r.kind === "tcp") {
    const c = await tcpConnect(r.url);
    const out: unknown[] = [];
    for (const cmd of commands) out.push(await c.sendCommand(cmd.map(String)));
    return out;
  }
  const res = await fetch(`${r.url}/pipeline`, {
    method: "POST",
    headers: { Authorization: `Bearer ${r.token}`, "Content-Type": "application/json" },
    body: JSON.stringify(commands),
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`保存先の応答が正しくありません（HTTP ${res.status}）`);
  const out = (await res.json()) as { result?: unknown; error?: string }[];
  const err = out.find((x) => x.error);
  if (err) throw new Error(`保存先でエラー：${err.error}`);
  return out.map((x) => x.result);
}

// ---------- 手元用のファイル ----------

const FILE = path.join(process.cwd(), ".data", "sales.json");
type FileData = { records: Record<string, SalesRecord>; version?: number; fails: Record<string, { n: number; until: number }> };

async function readFile(): Promise<FileData> {
  try {
    return JSON.parse(await fs.readFile(FILE, "utf8")) as FileData;
  } catch {
    return { records: {}, fails: {} };
  }
}

async function writeFile(d: FileData): Promise<void> {
  await fs.mkdir(path.dirname(FILE), { recursive: true });
  await fs.writeFile(FILE, JSON.stringify(d, null, 1));
}

function backend(): { kind: "redis"; r: Redis } | { kind: "file" } {
  const r = redisFromEnv();
  if (r) return { kind: "redis", r };
  if (process.env.VERCEL) throw new StoreNotConfigured();
  return { kind: "file" };
}

// ---------- 記録 ----------

/**
 * 今の版の番号と記録。since（画面が持っている版）と同じなら記録は返さない（records が無い）。
 * 版の番号を先に読むので、間に書き込みがあっても「古い番号＋新しい記録」になるだけで、次の確かめで読み直される。
 */
export async function snapshot(since?: number): Promise<{ version: number; records?: SalesRecord[] }> {
  const b = backend();
  if (b.kind === "file") {
    const d = await readFile();
    const version = d.version ?? 0;
    return version === since ? { version } : { version, records: Object.values(d.records) };
  }
  const [v] = (await redis(b.r, [["GET", VERSION_KEY]])) as [string | null];
  const version = Number(v ?? 0) || 0;
  if (version === since) return { version };
  const [raw] = await redis(b.r, [["HGETALL", RECORDS_KEY]]);
  const values = hashValues(raw);
  const records: SalesRecord[] = [];
  for (const v of values) {
    try {
      records.push(JSON.parse(v) as SalesRecord);
    } catch {
      // 壊れた1件は飛ばす（ほかの記録は出す）
    }
  }
  return { version, records };
}

/** HGETALL の答え（[欄, 値, 欄, 値…] か、欄 → 値の入れ物）から値だけを取り出す */
function hashValues(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.filter((_, i) => i % 2 === 1).map(String);
  if (raw instanceof Map) return [...raw.values()].map(String);
  if (raw && typeof raw === "object") return Object.values(raw).map(String);
  return [];
}

export async function getRecord(id: string): Promise<SalesRecord | null> {
  const b = backend();
  if (b.kind === "file") return (await readFile()).records[id] ?? null;
  const [v] = (await redis(b.r, [["HGET", RECORDS_KEY, id]])) as [string | null];
  return v ? (JSON.parse(String(v)) as SalesRecord) : null;
}

/** 書いて、進めたあとの版の番号を返す */
export async function saveRecords(records: SalesRecord[]): Promise<number> {
  const b = backend();
  if (b.kind === "file") {
    const d = await readFile();
    for (const r of records) d.records[r.id] = r;
    d.version = (d.version ?? 0) + 1;
    await writeFile(d);
    return d.version;
  }
  const out = await redis(b.r, [["HSET", RECORDS_KEY, ...records.flatMap((r) => [r.id, JSON.stringify(r)])], ["INCR", VERSION_KEY]]);
  return Number(out[1]);
}

/** 消して、進めたあとの版の番号を返す */
export async function deleteRecord(id: string): Promise<number> {
  const b = backend();
  if (b.kind === "file") {
    const d = await readFile();
    delete d.records[id];
    d.version = (d.version ?? 0) + 1;
    await writeFile(d);
    return d.version;
  }
  const out = await redis(b.r, [["HDEL", RECORDS_KEY, id], ["INCR", VERSION_KEY]]);
  return Number(out[1]);
}

// ---------- ログインの失敗回数（総当たり対策） ----------

/** この時間（秒）のうちに MAX_FAILS 回間違えたら、時間が過ぎるまで受け付けない */
export const FAIL_WINDOW_SEC = 15 * 60;
export const MAX_FAILS = 10;

const failKey = (who: string) => `login:fail:${who}`;

/** 今の失敗回数。保存先が無いときは数えない（0） */
export async function failCount(who: string): Promise<number> {
  try {
    const b = backend();
    if (b.kind === "file") {
      const f = (await readFile()).fails[who];
      return f && f.until > Date.now() ? f.n : 0;
    }
    const [v] = (await redis(b.r, [["GET", failKey(who)]])) as [string | null];
    return Number(v ?? 0) || 0;
  } catch {
    return 0;
  }
}

export async function addFail(who: string): Promise<void> {
  try {
    const b = backend();
    if (b.kind === "file") {
      const d = await readFile();
      const f = d.fails[who];
      d.fails[who] = f && f.until > Date.now() ? { n: f.n + 1, until: f.until } : { n: 1, until: Date.now() + FAIL_WINDOW_SEC * 1000 };
      await writeFile(d);
      return;
    }
    await redis(b.r, [
      ["INCR", failKey(who)],
      ["EXPIRE", failKey(who), FAIL_WINDOW_SEC, "NX"],
    ]);
  } catch {
    // 数えられなくてもログインの判定には影響させない
  }
}

export async function clearFails(who: string): Promise<void> {
  try {
    const b = backend();
    if (b.kind === "file") {
      const d = await readFile();
      delete d.fails[who];
      await writeFile(d);
      return;
    }
    await redis(b.r, [["DEL", failKey(who)]]);
  } catch {
    // 消せなくても時間で消える
  }
}
