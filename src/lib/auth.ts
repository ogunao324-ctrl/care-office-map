/**
 * ログイン（営業担当で共有する1つのパスワード）
 *
 * 個人ごとのアカウントは作らない（2026-12-04、ユーザーの指示「営業担当の人だけで共有する。
 * トップページでパスワードを入れてログインする感じ。個人ごとのアカウントは要らない」）。
 *
 * - パスワードは Vercel の環境変数 APP_PASSWORD に置く（コードにもリポジトリにも書かない）
 * - 合っていたら、署名した印（Cookie）を渡す。中身は有効期限と署名だけで、個人の情報は入れない
 * - 署名の鍵は AUTH_SECRET（あれば）。無ければパスワードから作る
 * - 署名にはパスワードの指紋も混ぜるので、パスワードを変えると全員がログアウトされる
 *   （辞めた人がいたらパスワードを変えればよい）
 *
 * proxy.ts（全ページの入口）と API の両方で使うので、Node でも Edge でも動く Web Crypto だけで書く。
 */

export const SESSION_COOKIE = "com_session";
/** ログインが続く日数（iPad で毎日入れ直さなくて済むように長め） */
export const SESSION_DAYS = 30;

const enc = new TextEncoder();

function b64url(buf: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(key: string, data: string): Promise<string> {
  const k = await crypto.subtle.importKey("raw", enc.encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", k, enc.encode(data)));
}

async function sha256(data: string): Promise<string> {
  return b64url(await crypto.subtle.digest("SHA-256", enc.encode(data)));
}

/** 長さに依らず、最後まで比べる（どこで違ったかを時間で悟られないように） */
function sameText(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

export type AuthConfig = { password: string; secret?: string };

/** 環境変数から。パスワードが無ければ null（本番ではログインできない状態として扱う） */
export function authConfigFromEnv(env: Record<string, string | undefined> = process.env): AuthConfig | null {
  const password = env.APP_PASSWORD?.trim();
  if (!password) return null;
  const secret = env.AUTH_SECRET?.trim();
  return { password, secret: secret || undefined };
}

async function signingKey(cfg: AuthConfig): Promise<string> {
  return cfg.secret ?? `care-office-map:${await sha256(cfg.password)}`;
}

/** 入力されたパスワードが合っているか。比べるのはハッシュ同士（長さも漏らさない） */
export async function checkPassword(input: string, cfg: AuthConfig): Promise<boolean> {
  const [a, b] = await Promise.all([sha256(`pw:${input}`), sha256(`pw:${cfg.password}`)]);
  return sameText(a, b);
}

/** ログインの印を作る。形は「v1.有効期限（秒）.署名」 */
export async function createSession(cfg: AuthConfig, now = Date.now()): Promise<string> {
  const exp = Math.floor(now / 1000) + SESSION_DAYS * 86400;
  const pw = await sha256(cfg.password);
  return `v1.${exp}.${await hmac(await signingKey(cfg), `v1.${exp}.${pw}`)}`;
}

/** 印が正しく、期限内か */
export async function verifySession(token: string | undefined, cfg: AuthConfig, now = Date.now()): Promise<boolean> {
  if (!token) return false;
  const m = /^v1\.(\d{1,12})\.([A-Za-z0-9_-]{20,})$/.exec(token);
  if (!m) return false;
  const exp = Number(m[1]);
  if (!(exp * 1000 > now)) return false;
  const pw = await sha256(cfg.password);
  const want = await hmac(await signingKey(cfg), `v1.${exp}.${pw}`);
  return sameText(want, m[2]);
}

/** ログイン後の戻り先。よそのサイトへ飛ばされないよう、このサイトの中の道だけ許す */
export function safeNext(v: unknown): string {
  if (typeof v !== "string" || !v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\")) return "/";
  if (v.startsWith("/login") || v.startsWith("/api/")) return "/";
  return v.slice(0, 200);
}
