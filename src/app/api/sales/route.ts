import { NextResponse, type NextRequest } from "next/server";
import { sanitizeInput, type SalesRecord } from "@/lib/sales";
import { deleteRecord, getRecord, listRecords, saveRecords, StoreNotConfigured } from "@/lib/server/store";
import { isLoggedIn, sameOrigin } from "@/lib/server/request";

/**
 * 営業の記録（全員で共有）
 *  GET    … 全部
 *  POST   … 足す。{ records: [...] } で何か所にもまとめて（FAX を一斉に送ったときなど）
 *  PUT    … 直す。{ id, ...中身 }
 *  DELETE … 消す。?id=…
 */

export const dynamic = "force-dynamic";

const MAX_BULK = 50;

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

async function guard(req: NextRequest, write: boolean): Promise<NextResponse | null> {
  if (!(await isLoggedIn(req))) return fail("ログインしてください", 401);
  if (write && !sameOrigin(req)) return fail("送信元が正しくありません", 403);
  return null;
}

function storeError(e: unknown) {
  if (e instanceof StoreNotConfigured) return fail(e.message, 503);
  console.error(e);
  return fail("記録の保存先に接続できませんでした。少し待ってからやり直してください。", 502);
}

export async function GET(req: NextRequest) {
  const g = await guard(req, false);
  if (g) return g;
  try {
    return NextResponse.json({ records: await listRecords() }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return storeError(e);
  }
}

export async function POST(req: NextRequest) {
  const g = await guard(req, true);
  if (g) return g;
  const body = (await req.json().catch(() => null)) as { records?: unknown[] } | null;
  const list = Array.isArray(body?.records) ? body.records : [body];
  if (!list.length || list.length > MAX_BULK) return fail(`一度に記録できるのは${MAX_BULK}か所までです`, 400);
  const now = new Date().toISOString();
  const out: SalesRecord[] = [];
  for (const item of list) {
    const v = sanitizeInput(item);
    if (!v.ok) return fail(v.error, 400);
    out.push({ ...v.value, id: crypto.randomUUID(), createdAt: now, updatedAt: now });
  }
  try {
    await saveRecords(out);
    return NextResponse.json({ records: out });
  } catch (e) {
    return storeError(e);
  }
}

export async function PUT(req: NextRequest) {
  const g = await guard(req, true);
  if (g) return g;
  const body = (await req.json().catch(() => null)) as { id?: unknown } | null;
  const id = typeof body?.id === "string" ? body.id : "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return fail("記録が見つかりません", 404);
  const v = sanitizeInput(body);
  if (!v.ok) return fail(v.error, 400);
  try {
    const cur = await getRecord(id);
    if (!cur) return fail("記録が見つかりません（ほかの人が消した可能性があります）", 404);
    const rec: SalesRecord = { ...v.value, id, createdAt: cur.createdAt, updatedAt: new Date().toISOString() };
    await saveRecords([rec]);
    return NextResponse.json({ record: rec });
  } catch (e) {
    return storeError(e);
  }
}

export async function DELETE(req: NextRequest) {
  const g = await guard(req, true);
  if (g) return g;
  const id = req.nextUrl.searchParams.get("id") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(id)) return fail("記録が見つかりません", 404);
  try {
    await deleteRecord(id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return storeError(e);
  }
}
