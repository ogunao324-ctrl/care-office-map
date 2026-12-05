import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse, type NextRequest } from "next/server";
import { COMPANY_NAME } from "@/config";
import type { OfficeData } from "@/lib/offices";
import { buildReport, reportFileName } from "@/lib/report";
import { todayIso } from "@/lib/sales";
import { renderReportPdf } from "@/lib/server/report-pdf";
import { isLoggedIn } from "@/lib/server/request";
import { snapshot, StoreNotConfigured } from "@/lib/server/store";

/**
 * 営業活動報告書（PDF）
 *  GET /api/report?month=2026-12            … その月の全員の記録
 *  GET /api/report?month=2026-12&by=小川    … 記録した人で絞る
 *  &dl=1 を付けると「ダウンロード」として返す（付けなければ画面で開く）
 *
 * 記録は Redis から、事業所の種類は public/data/offices.json から読む（どちらもサーバーの中）。
 * 書体と offices.json は next.config.ts の outputFileTracingIncludes でこの API に同梱している。
 */

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET(req: NextRequest) {
  if (!(await isLoggedIn(req))) return fail("ログインしてください", 401);
  const q = req.nextUrl.searchParams;
  const month = q.get("month") ?? "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return fail("月の形が正しくありません（例：2026-12）", 400);
  const by = (q.get("by") ?? "").trim().slice(0, 40) || undefined;

  let records;
  try {
    records = (await snapshot()).records ?? [];
  } catch (e) {
    if (e instanceof StoreNotConfigured) return fail(e.message, 503);
    console.error(e);
    return fail("記録の保存先に接続できませんでした。少し待ってからやり直してください。", 502);
  }
  const data = JSON.parse(await readFile(path.join(process.cwd(), "public/data/offices.json"), "utf8")) as OfficeData;
  const report = buildReport(records, data.offices, { month, by, company: COMPANY_NAME, today: todayIso() });
  const pdf = await renderReportPdf(report);

  const name = reportFileName(month, by);
  const disp = q.get("dl") === "1" ? "attachment" : "inline";
  return new NextResponse(Buffer.from(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `${disp}; filename="report.pdf"; filename*=UTF-8''${encodeURIComponent(name)}`,
      "Cache-Control": "no-store",
    },
  });
}
